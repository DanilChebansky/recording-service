import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../security/password.js';
import { openDatabase } from './connection.js';

if (process.env.NODE_ENV === 'production') {
  throw new Error('Development seed data cannot be applied when NODE_ENV=production.');
}

const testUsers = [
  {
    email: 'admin@nogotochki.test',
    role: 'admin',
    firstName: 'Алексей',
    lastName: 'Администратор',
    password: process.env.DEV_ADMIN_PASSWORD,
  },
  {
    email: 'master@nogotochki.test',
    role: 'master',
    firstName: 'Мария',
    lastName: 'Иванова',
    password: process.env.DEV_MASTER_PASSWORD,
  },
  {
    email: 'client@nogotochki.test',
    role: 'client',
    firstName: 'Анна',
    lastName: 'Клиентова',
    password: process.env.DEV_CLIENT_PASSWORD,
  },
];

for (const user of testUsers) {
  if (typeof user.password !== 'string' || user.password.length < 12) {
    throw new Error(`Set a development password of at least 12 characters for ${user.email}.`);
  }
}

const serverDirectory = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const migrationFile = '001_initial_schema.sql';
const seedMasterTwo = {
  firstName: 'Алина',
  lastName: 'Петрова',
  specialization: 'Мастер по оформлению бровей',
};
const serviceFixtures = [
  { key: 'manicure-coating', category: 'manicure', name: 'Маникюр с покрытием', description: 'Маникюр и однотонное покрытие.', duration: 90, price: 240_000, master: 0 },
  { key: 'manicure-care', category: 'manicure', name: 'Маникюр без покрытия', description: 'Аккуратная обработка и уход без покрытия.', duration: 45, price: 120_000, master: 0 },
  { key: 'nail-removal', category: 'manicure', name: 'Снятие и маникюр', description: 'Снятие старого покрытия и маникюр.', duration: 75, price: 200_000, master: 0 },
  { key: 'brow-shape-color', category: 'brows', name: 'Коррекция и окрашивание бровей', description: 'Коррекция формы и окрашивание.', duration: 45, price: 150_000, master: 1 },
  { key: 'brow-shape', category: 'brows', name: 'Коррекция формы бровей', description: 'Коррекция формы бровей без окрашивания.', duration: 30, price: 90_000, master: 1 },
];

function utcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function sqlDateForZone(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function weekdayForSqlDate(dateString) {
  const [year, month, day] = dateString.split('-').map(Number);
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

function addDays(dateString, days) {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function nextWorkDates(today, weekdays, count) {
  const result = [];
  for (let offset = 1; result.length < count && offset <= 21; offset += 1) {
    const date = addDays(today, offset);
    if (weekdays.includes(weekdayForSqlDate(date))) result.push(date);
  }
  if (result.length !== count) throw new Error('Could not find enough upcoming work days for seed bookings.');
  return result;
}

function offsetAt(instantMs, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instantMs));
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const localAsUtc = Date.UTC(
    Number(values.year), Number(values.month) - 1, Number(values.day),
    Number(values.hour), Number(values.minute), Number(values.second),
  );
  return localAsUtc - Math.floor(instantMs / 1000) * 1000;
}

function localDateTimeToUtc(dateString, timeString, timezone) {
  const [year, month, day] = dateString.split('-').map(Number);
  const [hour, minute] = timeString.split(':').map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let guess = localAsUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const nextGuess = localAsUtc - offsetAt(guess, timezone);
    if (nextGuess === guess) break;
    guess = nextGuess;
  }
  return new Date(guess).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function ensurePerson(database, { firstName, lastName, phone = null }) {
  const now = utcNow();
  const result = database.prepare(`
    INSERT INTO people (first_name, last_name, phone, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(firstName, lastName, phone, now, now);
  return Number(result.lastInsertRowid);
}

function ensureUser(database, fixture) {
  const passwordHash = hashPassword(fixture.password);
  const existing = database.prepare(`
    SELECT id, person_id FROM users WHERE email = ? COLLATE NOCASE
  `).get(fixture.email);
  const now = utcNow();
  let userId;
  let personId;

  if (existing) {
    userId = existing.id;
    personId = existing.person_id;
    database.prepare(`
      UPDATE people SET first_name = ?, last_name = ?, updated_at = ? WHERE id = ?
    `).run(fixture.firstName, fixture.lastName, now, personId);
    database.prepare(`
      UPDATE users SET password_hash = ?, is_active = 1, updated_at = ? WHERE id = ?
    `).run(passwordHash, now, userId);
  } else {
    personId = ensurePerson(database, fixture);
    const result = database.prepare(`
      INSERT INTO users (person_id, email, password_hash, is_active, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run(personId, fixture.email, passwordHash, now, now);
    userId = Number(result.lastInsertRowid);
  }

  database.prepare('DELETE FROM user_roles WHERE user_id = ? AND role <> ?').run(userId, fixture.role);
  database.prepare('INSERT OR IGNORE INTO user_roles (user_id, role) VALUES (?, ?)').run(userId, fixture.role);
  return { userId, personId, email: fixture.email, role: fixture.role };
}

function ensureMaster(database, personId, specialization) {
  const now = utcNow();
  const existing = database.prepare('SELECT id FROM masters WHERE person_id = ?').get(personId);
  if (existing) {
    database.prepare(`
      UPDATE masters SET specialization = ?, is_bookable = 1, is_active = 1, updated_at = ? WHERE id = ?
    `).run(specialization, now, existing.id);
    return existing.id;
  }
  const result = database.prepare(`
    INSERT INTO masters (person_id, specialization, is_bookable, is_active, created_at, updated_at)
    VALUES (?, ?, 1, 1, ?, ?)
  `).run(personId, specialization, now, now);
  return Number(result.lastInsertRowid);
}

function ensureSecondMaster(database) {
  const existing = database.prepare(`
    SELECT m.id, m.person_id FROM masters m
    JOIN people p ON p.id = m.person_id
    WHERE p.first_name = ? AND p.last_name = ?
    ORDER BY m.id LIMIT 1
  `).get(seedMasterTwo.firstName, seedMasterTwo.lastName);
  if (existing) return ensureMaster(database, existing.person_id, seedMasterTwo.specialization);

  const personId = ensurePerson(database, seedMasterTwo);
  return ensureMaster(database, personId, seedMasterTwo.specialization);
}

function ensureService(database, fixture) {
  const existing = database.prepare(`
    SELECT s.id AS service_id, sv.id AS version_id
    FROM services s
    JOIN service_versions sv ON sv.service_id = s.id
    WHERE s.category = ? AND sv.name = ?
    ORDER BY sv.version_no DESC LIMIT 1
  `).get(fixture.category, fixture.name);
  const now = utcNow();
  let serviceId;
  let versionId;

  if (existing) {
    serviceId = existing.service_id;
    versionId = existing.version_id;
    database.prepare('UPDATE services SET is_active = 1, updated_at = ? WHERE id = ?').run(now, serviceId);
    database.prepare(`
      UPDATE service_versions
      SET description = ?, duration_minutes = ?, price_minor = ?
      WHERE id = ?
    `).run(fixture.description, fixture.duration, fixture.price, versionId);
  } else {
    const serviceResult = database.prepare(`
      INSERT INTO services (category, is_active, created_at, updated_at)
      VALUES (?, 1, ?, ?)
    `).run(fixture.category, now, now);
    serviceId = Number(serviceResult.lastInsertRowid);
    const versionResult = database.prepare(`
      INSERT INTO service_versions
        (service_id, version_no, name, description, duration_minutes, price_minor, created_at)
      VALUES (?, 1, ?, ?, ?, ?, ?)
    `).run(serviceId, fixture.name, fixture.description, fixture.duration, fixture.price, now);
    versionId = Number(versionResult.lastInsertRowid);
  }

  return { ...fixture, serviceId, versionId };
}

function ensureWeeklyInterval(database, masterId, weekday, startTime, endTime) {
  const validFrom = '2020-01-01';
  const existing = database.prepare(`
    SELECT id FROM master_working_intervals
    WHERE master_id = ? AND weekday = ? AND start_time = ? AND end_time = ? AND valid_from = ? AND valid_until IS NULL
  `).get(masterId, weekday, startTime, endTime, validFrom);
  if (existing) return;

  const now = utcNow();
  database.prepare(`
    INSERT INTO master_working_intervals
      (master_id, weekday, start_time, end_time, valid_from, valid_until, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(masterId, weekday, startTime, endTime, validFrom, now, now);
}

function ensureSalonSettings(database) {
  const now = utcNow();
  database.prepare(`
    INSERT OR IGNORE INTO salon_settings
      (id, name, timezone, slot_step_minutes, created_at, updated_at)
    VALUES (1, 'Ноготочки — тестовый салон', 'Asia/Yekaterinburg', 15, ?, ?)
  `).run(now, now);
}

function ensureBooking(database, fixture) {
  const startsAt = localDateTimeToUtc(fixture.date, fixture.startTime, fixture.timezone);
  const durationMs = fixture.service.duration * 60_000;
  const endsAt = new Date(Date.parse(startsAt) + durationMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const now = utcNow();
  const existing = database.prepare('SELECT id FROM bookings WHERE public_code = ?').get(fixture.publicCode);
  let bookingId;
  const values = [fixture.clientPersonId, fixture.masterId, startsAt, endsAt, now];

  if (existing) {
    bookingId = existing.id;
    database.prepare(`
      UPDATE bookings SET client_person_id = ?, master_id = ?, starts_at = ?, ends_at = ?,
        status = 'confirmed', client_note = NULL, updated_at = ?, cancelled_at = NULL, cancelled_by_user_id = NULL
      WHERE id = ?
    `).run(...values, bookingId);
  } else {
    const result = database.prepare(`
      INSERT INTO bookings
        (public_code, client_person_id, master_id, starts_at, ends_at, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?)
    `).run(fixture.publicCode, ...values.slice(0, 4), now, now);
    bookingId = Number(result.lastInsertRowid);
  }

  database.prepare('DELETE FROM booking_services WHERE booking_id = ? AND position <> 1').run(bookingId);
  database.prepare(`
    INSERT INTO booking_services (booking_id, service_version_id, position)
    VALUES (?, ?, 1)
    ON CONFLICT (booking_id, position) DO UPDATE SET service_version_id = excluded.service_version_id
  `).run(bookingId, fixture.service.versionId);
  return { id: bookingId, publicCode: fixture.publicCode, startsAt, endsAt, masterId: fixture.masterId };
}

const database = openDatabase();
try {
  const migration = database.prepare('SELECT 1 FROM schema_migrations WHERE filename = ?').get(migrationFile);
  if (!migration) throw new Error('Database schema is missing. Run `npm run db:migrate` first.');

  ensureSalonSettings(database);
  const settings = database.prepare('SELECT timezone FROM salon_settings WHERE id = 1').get();
  if (!settings) throw new Error('Salon settings are missing. Run the initial migration and create salon settings first.');

  database.exec('BEGIN IMMEDIATE');
  try {
    const users = testUsers.map((fixture) => ensureUser(database, fixture));
    const masters = [
      ensureMaster(database, users[1].personId, 'Мастер ногтевого сервиса'),
      ensureSecondMaster(database),
    ];
    const services = serviceFixtures.map((fixture) => ensureService(database, fixture));

    for (const service of services) {
      database.prepare('INSERT OR IGNORE INTO master_services (master_id, service_id, created_at) VALUES (?, ?, ?)')
        .run(masters[service.master], service.serviceId, utcNow());
    }

    for (let weekday = 0; weekday <= 5; weekday += 1) {
      ensureWeeklyInterval(database, masters[0], weekday, '09:00', '18:00');
    }
    for (let weekday = 0; weekday <= 4; weekday += 1) {
      ensureWeeklyInterval(database, masters[1], weekday, '09:00', '17:00');
    }

    const today = sqlDateForZone(new Date(), settings.timezone);
    const masterOneDates = nextWorkDates(today, [0, 1, 2, 3, 4, 5], 2);
    const masterTwoDates = nextWorkDates(today, [0, 1, 2, 3, 4], 1);
    const bookings = [
      ensureBooking(database, {
        publicCode: 'DEV-BOOKING-01', clientPersonId: users[2].personId, masterId: masters[0],
        date: masterOneDates[0], startTime: '10:00', timezone: settings.timezone, service: services[0],
      }),
      ensureBooking(database, {
        publicCode: 'DEV-BOOKING-02', clientPersonId: users[2].personId, masterId: masters[1],
        date: masterTwoDates[0], startTime: '11:00', timezone: settings.timezone, service: services[3],
      }),
      ensureBooking(database, {
        publicCode: 'DEV-BOOKING-03', clientPersonId: users[2].personId, masterId: masters[0],
        date: masterOneDates[1], startTime: '13:00', timezone: settings.timezone, service: services[1],
      }),
    ];

    database.exec('COMMIT');
    console.log('Development data is ready. Passwords are stored only as scrypt hashes.');
    console.log('Users:');
    for (const user of users) console.log(`  ${user.role}: ${user.email}`);
    console.log(`Masters: ${masters.length}`);
    console.log(`Services: ${services.length}`);
    console.log(`Bookings: ${bookings.map(({ publicCode, startsAt }) => `${publicCode} ${startsAt}`).join('; ')}`);
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
} finally {
  database.close();
}
