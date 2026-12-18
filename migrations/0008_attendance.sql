CREATE TABLE att_sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius INTEGER NOT NULL DEFAULT 150
);
ALTER TABLE staff_users ADD COLUMN site_id INTEGER;
ALTER TABLE staff_users ADD COLUMN shift_start TEXT NOT NULL DEFAULT '08:00';
ALTER TABLE staff_users ADD COLUMN shift_end TEXT NOT NULL DEFAULT '17:00';
ALTER TABLE staff_users ADD COLUMN workdays TEXT NOT NULL DEFAULT '1,2,3,4,5,6';
ALTER TABLE staff_users ADD COLUMN att_consent INTEGER NOT NULL DEFAULT 0;
CREATE TABLE attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  accuracy REAL NOT NULL,
  distance INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  late_min INTEGER NOT NULL DEFAULT 0,
  selfie TEXT NOT NULL DEFAULT '',
  UNIQUE (staff_id, day, kind)
);
CREATE INDEX attendance_day ON attendance (day);
CREATE TABLE leaves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  type TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  UNIQUE (staff_id, day)
);
UPDATE roles SET perms = perms || ',attendance' WHERE builtin = 1 AND perms NOT LIKE '%attendance%';
