# Backend runtime

- Runtime: Node.js 24 LTS (`.nvmrc`; enforced by `engines` and `engine-strict`).
- SQLite driver: Node.js built-in `node:sqlite` (`DatabaseSync`); there is no external SQLite package.
- Database file: `server/data/booking.sqlite` by default. Override with `DATABASE_PATH` in the project-root `.env`.

## Beget deployment notes

Check `node --version` in the same SSH environment that will run the app. It must report Node 24.x. If the Beget VPS image provides another version, install/select Node 24 LTS on the VPS before installing dependencies or applying migrations. Do not rely on the Node version from a different shell or hosting environment.

For a new deployment, create the production `.env` with restricted file permissions, set `NODE_ENV=production` and a persistent `DATABASE_PATH`, install dependencies with `npm ci`, then run `npm run db:migrate` once as the deployment step. Do not run `db:reset` or `db:seed` against production data.

## Development data

Set `DEV_ADMIN_PASSWORD`, `DEV_MASTER_PASSWORD`, and `DEV_CLIENT_PASSWORD` in the project-root `.env` to unique values of at least 12 characters, then run `npm run db:seed`. The seed script refuses to run in production, hashes each password with the shared scrypt helper, and updates or reuses its fixture rows on repeat runs.

The built-in `node:sqlite` API is still marked experimental by Node.js. The module is enabled without `--experimental-sqlite` on Node 24, but pinning the runtime line and validating upgrades on staging remain important.
# Booking API

Run `npm run db:migrate`, configure the ignored project-root `.env` from `.env.example`, then `npm start`. The API listens on `PORT` (3000 by default). All request and response bodies use JSON. Protected routes accept `Authorization: Bearer <token>`. Bearer tokens are random, expire after `AUTH_TOKEN_TTL_MINUTES` (default 480), and only their SHA-256 hashes are stored in `auth_sessions`.

The product passport includes e-mail password recovery. It is not implemented yet because no mail delivery provider is configured; reset-token storage alone cannot securely deliver a recovery link.

## Endpoints

| Method and path | Access | Purpose |
|---|---|---|
| `GET /api/me` | Authenticated | Return own profile and roles. |
| `PATCH /api/me` | Authenticated | Update own name, phone, and e-mail. |
| `GET /api/notifications` | Authenticated | List the signed-in account’s internal notifications. |
| `POST /api/notifications/{id}/read` | Authenticated | Mark an owned notification as read. |
| `GET /api/master/bookings` | Master | List only bookings assigned to the signed-in master. |
| `GET /api/master/bookings/{id}` | Master | View an assigned booking and its client contact details. |
| `PATCH /api/admin/bookings/{id}` | Admin | Edit master, client, start, services, note, or intentional-overlap flag; schedule checks apply unless overlap is explicitly allowed. |
| `GET /api/admin/schedule?masterId=…&date=YYYY-MM-DD` | Admin | View weekly hours or a day’s intervals, blocks, and active bookings. |
| `PUT /api/admin/schedule/overrides` | Admin | Replace local work windows for one date; an empty list closes that date, if no active booking is excluded. |
| `POST /api/admin/schedule/blocks` | Admin | Add a UTC block if it does not conflict with an active booking. |
| `DELETE /api/admin/schedule/blocks/{id}` | Admin | Remove a schedule block. |

| `POST /api/auth/register` | Public | Create a client account and return a bearer token. Body: `firstName`, `lastName`, `email`, `password`, optional `phone`. |
| `POST /api/auth/login` | Public | Verify credentials and return a bearer token. |
| `POST /api/auth/logout` | Authenticated | Revoke this process-local token and clear the caller's holds. |
| `GET /api/services` | Public | Return active services with current name, description, duration and price in minor currency units. |
| `GET /api/masters?serviceId=1&serviceId=2` | Public | Return bookable active masters, optionally those capable of all requested services. |
| `GET /api/availability?masterId=1&date=YYYY-MM-DD&serviceId=1&serviceId=2` | Public | Calculate starts in salon local-date schedule, excluding active bookings, blocks and holds. Each visit uses total selected-service duration. Times are returned in UTC. |
| `POST /api/holds` | Client | Hold an available start for `HOLD_MINUTES` (default 5). Body: `masterId`, `date`, UTC `startsAt`, `serviceIds`. Returns opaque `holdToken` and `expiresAt`. |
| `DELETE /api/holds/{holdToken}` | Client | Release the caller's hold. Expired holds are also swept automatically. |
| `POST /api/bookings` | Client | Create a confirmed booking with `masterId`, UTC `startsAt`, `serviceIds`, optional `clientNote`, and optional `holdToken`. Availability is checked again inside `BEGIN IMMEDIATE`; a successful booking consumes its hold, and a race conflict returns 409 with up to five nearest `availableSlots`. |
| `POST /api/master/bookings` | Master | Create a booking for `clientPersonId`; the authenticated master's own profile supplies `masterId`. Overlap remains forbidden. |
| `GET /api/bookings` | Client | List the caller's own bookings. |
| `GET /api/bookings/{id}` | Client | Return details only when the booking belongs to the caller. |
| `POST /api/bookings/{id}/reschedule` | Client | Move the caller's pending/confirmed booking to UTC `startsAt`; retains its original service versions and checks availability. Cancelled or completed bookings cannot be reopened through this route. |
| `POST /api/bookings/{id}/cancel` | Client | Cancel the caller's pending or confirmed booking. |
| `GET /api/admin/bookings` | Admin | View all bookings with limited client-independent booking data. |
| `POST /api/admin/bookings` | Admin | Create a booking for `clientPersonId`. Body includes `masterId`, UTC `startsAt`, `serviceIds`, optional `clientNote`, and optional boolean `intentionalOverlap`. Only this admin route honors the overlap flag. |
| `GET /api/admin/services` | Admin | List current service versions, including archived services. |
| `POST /api/admin/services` | Admin | Create a service and its first immutable service version. |
| `PATCH /api/admin/services/{id}` | Admin | Change category/active state and append a new service version. Body: `category`, `name`, optional `description`, `durationMinutes`, `priceMinor`, `isActive`. |
| `POST /api/admin/masters` | Admin | Create a master profile and optional `serviceIds` associations. Body: `firstName`, `lastName`, `specialization`, optional `photoUrl`, `serviceIds`. |
| `GET /api/admin/masters` | Admin | List all master profiles, including archived/non-bookable profiles and service associations. |
| `PATCH /api/admin/masters/{id}` | Admin | Update master/person profile, active/bookable flags and optionally replace `serviceIds`. |

Errors use JSON `{ "error": "..." }` with 400 for invalid input, 401 for missing/invalid authentication, 403 for insufficient role, 404 for absent resources, and 409 for uniqueness or schedule conflicts. A booking-overlap conflict has a user-safe message and an `availableSlots` array of UTC starts/ends; raw SQLite error text is never returned.

## Double-booking protection

Migration `003_intentional_booking_overlap.sql` adds the default-false `bookings.intentional_overlap` flag and installs a `BEFORE INSERT` and a `BEFORE UPDATE` trigger. Each checks active `pending`/`confirmed` bookings for the same master with the half-open overlap rule (`other.starts_at < new.ends_at AND other.ends_at > new.starts_at`), unless the new row has the administrator-only flag; cancelled bookings do not block, and touching boundaries are allowed. The trigger raises the internal marker `booking_overlap` for ordinary conflicting rows. A flagged row still participates as an ordinary active booking when later rows are checked.

`saveBooking` starts `BEGIN IMMEDIATE` before reading availability. SQLite obtains the reserved write lock at transaction start, so competing writers serialize before either can rely on a stale availability read. After rollback of a trigger conflict, the API recalculates the nearest free starts and returns 409 without exposing the database marker. The ordinary client booking route ignores `intentionalOverlap` even if supplied; `/api/admin/bookings` is protected by the administrator role check.

Client, master, administrator, reschedule, and development seed flows all persist through `writeBooking` in `src/db/booking-write.js`; it is the only application function containing an `INSERT INTO bookings`. The API's `saveBooking` applies role-specific policy and transaction checks before delegating the actual booking and service rows to that writer.

Password recovery remains unavailable until an e-mail delivery provider is configured. The schema contains reset-token storage, but returning a raw reset token from a public API would expose account recovery, so no insecure token-return endpoint is provided.

## Constraints

Slot holds are kept in process memory and do not coordinate across multiple server processes; sessions and logout revocation persist in the database. Expired holds are purged every 30 seconds and before availability checks. Login is limited to five attempts per IP per 15 minutes; registration to five attempts per IP per hour. UTC timestamps use ISO 8601 with seconds and `Z`; date-only schedule requests are interpreted using `salon_settings.timezone`. Prices are integer minor units. Responses use explicit projections and do not expose password hashes or unrelated contact data.
