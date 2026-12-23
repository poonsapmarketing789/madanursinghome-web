-- Uppathum care school: student registry, cohorts, class hours, tuition, scores.
CREATE TABLE school_courses (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  price_onsite REAL NOT NULL,
  price_online REAL NOT NULL,
  target_hours REAL NOT NULL DEFAULT 0, -- 0 = no target yet
  pass_pct REAL NOT NULL DEFAULT 60
);
INSERT INTO school_courses (code, title, price_onsite, price_online, target_hours) VALUES
  ('NA', 'การดูแลผู้ป่วย เด็กเล็กและผู้สูงอายุ', 35000, 30000, 0),
  ('CG', 'หลักสูตรผู้ดูแลผู้สูงอายุ 420 ชั่วโมง', 25000, 20000, 420);

CREATE TABLE school_students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL DEFAULT '',
  prefix TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  birthdate TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  guardian_name TEXT NOT NULL DEFAULT '',
  guardian_rel TEXT NOT NULL DEFAULT '',
  guardian_phone TEXT NOT NULL DEFAULT '',
  salt TEXT NOT NULL DEFAULT '',
  hash TEXT NOT NULL DEFAULT '', -- '' = no login yet
  must_change INTEGER NOT NULL DEFAULT 1,
  failed INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  consent_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_school_students_code ON school_students (code);

CREATE TABLE school_cohorts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course TEXT NOT NULL REFERENCES school_courses(code),
  name TEXT NOT NULL UNIQUE,
  start_on TEXT NOT NULL DEFAULT '',
  end_on TEXT NOT NULL DEFAULT ''
);

CREATE TABLE school_enrollments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES school_students(id),
  cohort_id INTEGER NOT NULL REFERENCES school_cohorts(id),
  mode TEXT NOT NULL,             -- onsite | online
  status TEXT NOT NULL DEFAULT 'studying', -- studying | graduated | paused | left
  enrolled_on TEXT NOT NULL,
  fee REAL NOT NULL,
  fee_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_school_enr_student ON school_enrollments (student_id);
CREATE INDEX idx_school_enr_cohort ON school_enrollments (cohort_id);

CREATE TABLE school_classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cohort_id INTEGER NOT NULL REFERENCES school_cohorts(id),
  day TEXT NOT NULL,
  topic TEXT NOT NULL,
  hours REAL NOT NULL,
  by_name TEXT NOT NULL
);
CREATE INDEX idx_school_classes_cohort ON school_classes (cohort_id, day);

CREATE TABLE school_marks (
  enroll_id INTEGER NOT NULL REFERENCES school_enrollments(id),
  class_id INTEGER NOT NULL REFERENCES school_classes(id),
  status TEXT NOT NULL,           -- present | late | absent | leave
  by_name TEXT NOT NULL,
  PRIMARY KEY (enroll_id, class_id)
);
CREATE INDEX idx_school_marks_class ON school_marks (class_id);

CREATE TABLE school_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  enroll_id INTEGER NOT NULL REFERENCES school_enrollments(id),
  paid_on TEXT NOT NULL,
  amount REAL NOT NULL,
  method TEXT NOT NULL,           -- cash | transfer
  note TEXT NOT NULL DEFAULT '',
  by_name TEXT NOT NULL,
  at INTEGER NOT NULL,
  voided_at INTEGER NOT NULL DEFAULT 0,
  voided_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_school_payments_enr ON school_payments (enroll_id);

CREATE TABLE school_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cohort_id INTEGER NOT NULL REFERENCES school_cohorts(id),
  name TEXT NOT NULL,
  max_score REAL NOT NULL
);
CREATE INDEX idx_school_items_cohort ON school_items (cohort_id);

CREATE TABLE school_scores (
  enroll_id INTEGER NOT NULL REFERENCES school_enrollments(id),
  item_id INTEGER NOT NULL REFERENCES school_items(id),
  score REAL NOT NULL,
  by_name TEXT NOT NULL,
  PRIMARY KEY (enroll_id, item_id)
);
CREATE INDEX idx_school_scores_item ON school_scores (item_id);

CREATE TABLE school_sessions (
  token_hash TEXT PRIMARY KEY,
  student_id INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

UPDATE roles SET perms = perms || ',students,stuedit,stuclass,stufee,stugrade,stuadmin' WHERE builtin = 1 AND perms NOT LIKE '%students%';
