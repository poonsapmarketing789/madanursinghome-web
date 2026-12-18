CREATE TABLE shift_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  short TEXT NOT NULL,
  shift_start TEXT NOT NULL,
  shift_end TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#5b21b6'
);
-- A row overrides the staff member's default weekly pattern for that day. shift_type_id 0 = day off.
CREATE TABLE roster (
  staff_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  shift_type_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (staff_id, day)
);
CREATE INDEX roster_day ON roster (day);
INSERT INTO shift_types (name, short, shift_start, shift_end, color) VALUES
  ('กะเช้า', 'ช', '07:00', '15:00', '#b8860b'),
  ('กะบ่าย', 'บ', '12:00', '20:00', '#2563eb'),
  ('กะปกติ', 'ป', '08:00', '17:00', '#5b21b6');
