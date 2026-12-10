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
