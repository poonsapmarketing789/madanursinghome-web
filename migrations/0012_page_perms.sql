-- every admin page gets its own permission; keep today's access for existing roles
UPDATE roles SET perms = perms || ',checkin' WHERE perms NOT LIKE '%checkin%';
UPDATE roles SET perms = perms || ',schedule' WHERE perms NOT LIKE '%schedule%';
UPDATE roles SET perms = perms || ',roster' WHERE perms LIKE '%attendance%' AND perms NOT LIKE '%roster%';
