-- allow several in/out pairs per day (e.g. two shifts): drop UNIQUE(staff_id, day, kind)
CREATE TABLE attendance_new (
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
  selfie TEXT NOT NULL DEFAULT ''
);
INSERT INTO attendance_new SELECT id, staff_id, day, kind, at, lat, lng, accuracy, distance, site_id, late_min, selfie FROM attendance;
DROP TABLE attendance;
ALTER TABLE attendance_new RENAME TO attendance;
CREATE INDEX attendance_day ON attendance (day);
CREATE INDEX attendance_staff_day ON attendance (staff_id, day, at);
