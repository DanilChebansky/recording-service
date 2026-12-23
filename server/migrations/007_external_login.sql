CREATE TABLE users_new (
  id INTEGER PRIMARY KEY,
  person_id INTEGER NOT NULL UNIQUE REFERENCES people(id),
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  provider TEXT,
  provider_id TEXT,
  CHECK ((provider IS NULL AND provider_id IS NULL) OR (provider IS NOT NULL AND provider_id IS NOT NULL))
);
INSERT INTO users_new(id,person_id,email,password_hash,is_active,created_at,updated_at)
SELECT id,person_id,email,password_hash,is_active,created_at,updated_at FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE UNIQUE INDEX uq_users_provider_identity ON users(provider, provider_id) WHERE provider IS NOT NULL;
ALTER TABLE auth_sessions ADD COLUMN client_only INTEGER NOT NULL DEFAULT 0 CHECK (client_only IN (0, 1));
