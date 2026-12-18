CREATE TABLE att_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  distance INTEGER,
  accuracy REAL,
  lat REAL,
  lng REAL
);
CREATE INDEX att_attempts_staff ON att_attempts (staff_id, at);
