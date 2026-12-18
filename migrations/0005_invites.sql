-- One-time invitation links for new staff accounts.
CREATE TABLE IF NOT EXISTS staff_invites (
  token_hash TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role_id INTEGER NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
