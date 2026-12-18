-- payroll: per-person pay setup, manual items per month, OT override, closed months with frozen slips
CREATE TABLE staff_pay (
  staff_id INTEGER PRIMARY KEY,
  pay_type TEXT NOT NULL DEFAULT 'month',   -- month | day | hour
  rate REAL NOT NULL DEFAULT 0,
  sso INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE payroll_adj (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id INTEGER NOT NULL,
  period TEXT NOT NULL,
  kind TEXT NOT NULL,                        -- add | deduct
  label TEXT NOT NULL,
  amount REAL NOT NULL
);
CREATE INDEX payroll_adj_period ON payroll_adj (period, staff_id);
CREATE TABLE payroll_ot (
  period TEXT NOT NULL,
  staff_id INTEGER NOT NULL,
  hours REAL NOT NULL,
  PRIMARY KEY (period, staff_id)
);
CREATE TABLE payroll_runs (
  period TEXT PRIMARY KEY,
  closed_at INTEGER NOT NULL,
  closed_by TEXT NOT NULL DEFAULT ''
);
CREATE TABLE payroll_slips (
  period TEXT NOT NULL,
  staff_id INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (period, staff_id)
);
UPDATE roles SET perms = perms || ',payslip' WHERE perms NOT LIKE '%payslip%';
UPDATE roles SET perms = perms || ',payroll' WHERE builtin = 1 AND perms NOT LIKE '%payroll%';
