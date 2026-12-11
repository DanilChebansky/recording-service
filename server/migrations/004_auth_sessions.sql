CREATE TABLE auth_sessions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_auth_sessions_user_expiry ON auth_sessions(user_id, expires_at);
CREATE INDEX idx_auth_sessions_expiry ON auth_sessions(expires_at);
