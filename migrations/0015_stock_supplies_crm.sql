-- admin corrections to attendance, stock, patient supplies, customer follow-up
ALTER TABLE attendance ADD COLUMN manual INTEGER NOT NULL DEFAULT 0;
CREATE TABLE att_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  punch_id INTEGER NOT NULL,
  old_at INTEGER,                            -- NULL = the clock-out was added by an admin
  new_at INTEGER NOT NULL,
  reason TEXT NOT NULL,
  edited_by TEXT NOT NULL,
  edited_at INTEGER NOT NULL
);
CREATE INDEX att_edits_staff ON att_edits (staff_id, day);

CREATE TABLE stock_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  branch TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'ชิ้น',
  price REAL NOT NULL DEFAULT 0,             -- charged to the family per unit
  qty REAL NOT NULL DEFAULT 0,
  min_qty REAL NOT NULL DEFAULT 0
);
CREATE TABLE stock_moves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  type TEXT NOT NULL,                        -- in | out | count | use | return
  delta REAL NOT NULL,
  after REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  by_name TEXT NOT NULL DEFAULT ''
);
CREATE INDEX stock_moves_item ON stock_moves (item_id, at);
CREATE TABLE stock_schedule (
  branch TEXT PRIMARY KEY,
  freq TEXT NOT NULL DEFAULT 'none',         -- none | daily | weekly | monthly
  day INTEGER NOT NULL DEFAULT 1,            -- weekday 0-6, or day of month 1-28
  time TEXT NOT NULL DEFAULT '09:00',
  last_sent TEXT NOT NULL DEFAULT ''
);
CREATE TABLE alert_recipients (line_user_id TEXT PRIMARY KEY);

CREATE TABLE patient_supplies (              -- taken from the centre's stock, billed monthly
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  qty REAL NOT NULL,
  price REAL NOT NULL,
  day TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  by_name TEXT NOT NULL DEFAULT ''
);
CREATE INDEX patient_supplies_day ON patient_supplies (day, resident_id);
CREATE TABLE personal_items (                -- brought in by the family, never billed
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resident_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'ชิ้น',
  qty REAL NOT NULL DEFAULT 0,
  min_qty REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',        -- new | contacted | visit | admitted | lost
  lost_reason TEXT NOT NULL DEFAULT '',
  next_follow TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE lead_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  by_name TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX lead_logs_lead ON lead_logs (lead_id, at);

ALTER TABLE residents ADD COLUMN admitted_on TEXT NOT NULL DEFAULT '';
ALTER TABLE residents ADD COLUMN discharged_on TEXT NOT NULL DEFAULT '';
ALTER TABLE residents ADD COLUMN source TEXT NOT NULL DEFAULT '';

UPDATE roles SET perms = perms || ',attedit,stock,crm' WHERE builtin = 1 AND perms NOT LIKE '%attedit%';
UPDATE roles SET perms = perms || ',supplies' WHERE (builtin = 1 OR perms LIKE '%updates%') AND perms NOT LIKE '%supplies%';
