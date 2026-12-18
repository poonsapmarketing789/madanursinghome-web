UPDATE roles SET perms = perms || ',stats' WHERE builtin = 1 AND perms NOT LIKE '%stats%';
INSERT OR IGNORE INTO roles (name, perms, builtin, created_at) VALUES ('ผู้ดูสถิติ', 'stats', 0, strftime('%s','now'));
