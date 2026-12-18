-- LINE contacts: everyone who added the OA. family_id is NULL until staff bind the contact to a family account.
CREATE TABLE IF NOT EXISTS line_contacts (
  line_user_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  family_id INTEGER,
  notify INTEGER NOT NULL DEFAULT 1,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_line_family ON line_contacts (family_id);
