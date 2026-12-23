// Staff attendance: GPS + selfie check-in/out, shifts, leaves and a monthly report (D1).
import { Env, json, clean } from './util';

const GRACE_MIN = 10; // late only after shift start + this many minutes
const MAX_ACCURACY_M = 100; // reject fixes less precise than this
const MAX_FIX_AGE_S = 120; // reject stale GPS fixes (replay)
const LEAVE_TYPES = ['ลาป่วย', 'ลากิจ', 'ลาพักร้อน', 'ลาอื่นๆ'];

const BKK = 7 * 3600;
const bkk = (sec: number) => new Date((sec + BKK) * 1000);
const dayOf = (sec: number) => bkk(sec).toISOString().slice(0, 10);
const minOfDay = (sec: number) => { const d = bkk(sec); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const validDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));
const dow = (day: string) => new Date(day + 'T00:00:00Z').getUTCDay();
const nowSec = () => Math.floor(Date.now() / 1000);

function haversine(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371000, r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

interface ST { id: number; name: string; short: string; shift_start: string; shift_end: string; color: string }
// What a person works on a given day: a roster row wins, otherwise their default weekly pattern.
function effective(s: any, day: string, ros: Map<string, number>, types: Map<number, ST>) {
  const k = s.id + '|' + day;
  if (ros.has(k)) {
    const id = ros.get(k)!;
    const ty = types.get(id);
    if (!id) return { work: false, start: '', end: '', ty: null as ST | null, custom: true };
    if (ty) return { work: true, start: ty.shift_start, end: ty.shift_end, ty, custom: true };
  }
  const wd = String(s.workdays).split(',').filter(Boolean).map(Number);
  return { work: wd.includes(dow(day)), start: s.shift_start, end: s.shift_end, ty: null as ST | null, custom: false };
}
const typeMap = (rows: any[]) => new Map<number, ST>(rows.map((t) => [t.id, t]));

interface Ctx { staffId: number | null; can: (p: string) => boolean; body: any; me: { name: string } }

export async function handleAttendance(env: Env, route: string, c: Ctx): Promise<Response | null> {
  const db = env.DB!;
  const deny = () => json({ ok: false, error: 'forbidden' }, 403);
  const body = c.body || {};
  const can = c.can;

  // ---- self service (every staff account) ----
  if (['admin/att/me', 'admin/att/consent', 'admin/att/punch'].includes(route) && !can('checkin')) return deny();
  if (route === 'admin/att/me') {
    if (!c.staffId) return json({ ok: true, noStaff: true });
    const u = await db.prepare('SELECT u.shift_start, u.shift_end, u.workdays, u.att_consent, u.site_id, s.name AS site FROM staff_users u LEFT JOIN att_sites s ON s.id = COALESCE(u.site_id, (SELECT MIN(id) FROM att_sites)) WHERE u.id = ?').bind(c.staffId).first<any>();
    if (!u) return json({ ok: true, noStaff: true });
    const rows = (await db.prepare('SELECT day, kind, at, late_min, distance FROM attendance WHERE staff_id = ? ORDER BY day DESC, at DESC LIMIT 80').bind(c.staffId).all()).results;
    const lv = (await db.prepare('SELECT day, type FROM leaves WHERE staff_id = ? ORDER BY day DESC LIMIT 10').bind(c.staffId).all()).results;
    const td = dayOf(nowSec());
    const tr = await db.prepare('SELECT r.shift_type_id AS t, s.name, s.shift_start AS a, s.shift_end AS b FROM roster r LEFT JOIN shift_types s ON s.id = r.shift_type_id WHERE r.staff_id = ? AND r.day = ?').bind(c.staffId, td).first<any>();
    const shiftToday = tr ? (tr.t && tr.a ? { start: tr.a, end: tr.b, workdays: u.workdays, name: tr.name } : { start: u.shift_start, end: u.shift_end, workdays: u.workdays, off: true }) : { start: u.shift_start, end: u.shift_end, workdays: u.workdays };
    return json({ ok: true, today: td, shift: shiftToday, consent: !!u.att_consent, site: u.site, ready: !!u.site, grace: GRACE_MIN, records: rows, leaves: lv });
  }
  if (route === 'admin/att/consent') {
    if (!c.staffId) return json({ ok: false, error: 'no_staff' }, 422);
    await db.prepare('UPDATE staff_users SET att_consent = 1 WHERE id = ?').bind(c.staffId).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/punch') {
    if (!c.staffId) return json({ ok: false, error: 'no_staff' }, 422);
    const kind = body.kind === 'out' ? 'out' : body.kind === 'in' ? 'in' : '';
    const lat = Number(body.lat), lng = Number(body.lng), acc = Number(body.accuracy), fixAt = Number(body.fix_at);
    const selfie = typeof body.selfie === 'string' ? body.selfie : '';
    if (!kind || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !Number.isFinite(acc)) return json({ ok: false, error: 'invalid' }, 422);
    if (!selfie.startsWith('data:image/jpeg;base64,') || selfie.length > 90_000) return json({ ok: false, error: 'selfie' }, 422);
    const u = await db.prepare('SELECT att_consent, site_id, shift_start FROM staff_users WHERE id = ?').bind(c.staffId).first<any>();
    if (!u?.att_consent) return json({ ok: false, error: 'consent' }, 422);
    const site = await db.prepare('SELECT id, lat, lng, radius FROM att_sites WHERE id = COALESCE(?, (SELECT MIN(id) FROM att_sites))').bind(u.site_id || null).first<any>();
    if (!site) return json({ ok: false, error: 'no_site' }, 422);
    const now = nowSec();
    const dist = haversine(lat, lng, site.lat, site.lng);
    const reject = async (reason: string, extra: Record<string, unknown> = {}) => {
      await db.prepare('INSERT INTO att_attempts (staff_id, at, kind, reason, distance, accuracy, lat, lng) VALUES (?,?,?,?,?,?,?,?)').bind(c.staffId, now, kind, reason, dist, acc, lat, lng).run();
      return json({ ok: false, error: reason, ...extra }, 422);
    };
    if (!Number.isFinite(fixAt) || Math.abs(now - fixAt / 1000) > MAX_FIX_AGE_S) return reject('stale_fix');
    if (acc > MAX_ACCURACY_M) return reject('low_accuracy', { accuracy: Math.round(acc) });
    if (dist > site.radius) return reject('outside', { distance: dist, radius: site.radius });
    const day = dayOf(now);
    // several in/out pairs a day are fine (two shifts), but they must alternate
    const last = await db.prepare('SELECT kind FROM attendance WHERE staff_id = ? AND day = ? ORDER BY at DESC, id DESC LIMIT 1').bind(c.staffId, day).first<{ kind: string }>();
    if (kind === 'out' && last?.kind !== 'in') return json({ ok: false, error: 'no_in' }, 422);
    if (kind === 'in' && last?.kind === 'in') return json({ ok: false, error: 'already' }, 409);
    const firstIn = kind === 'in' && !last;
    let startAt = u.shift_start as string;
    let off = false;
    const rr = await db.prepare('SELECT r.shift_type_id AS t, s.shift_start AS st FROM roster r LEFT JOIN shift_types s ON s.id = r.shift_type_id WHERE r.staff_id = ? AND r.day = ?').bind(c.staffId, day).first<any>();
    if (rr) { if (!rr.t) off = true; else if (rr.st) startAt = rr.st; }
    const late = firstIn && !off ? Math.max(0, minOfDay(now) - toMin(startAt)) : 0;
    const r = await db.prepare('INSERT INTO attendance (staff_id, day, kind, at, lat, lng, accuracy, distance, site_id, late_min, selfie) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(c.staffId, day, kind, now, lat, lng, acc, dist, site.id, late, selfie).run();
    if (!r.meta.changes) return json({ ok: false, error: 'already' }, 409);
    return json({ ok: true, at: now, distance: dist, late: late > GRACE_MIN ? late : 0 });
  }

  // ---- roster: every staff account can read it ----
  if (route === 'admin/att/roster') {
    if (!can('schedule') && !can('roster')) return deny();
    const month = clean(body.month, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ ok: false, error: 'invalid' }, 422);
    const typeRows = (await db.prepare('SELECT id, name, short, shift_start, shift_end, color FROM shift_types ORDER BY id').all()).results as any[];
    const types = typeMap(typeRows);
    const staff = (await db.prepare('SELECT id, name, username, shift_start, shift_end, workdays FROM staff_users ORDER BY id').all()).results as any[];
    const ros = new Map<string, number>(((await db.prepare('SELECT staff_id, day, shift_type_id FROM roster WHERE day LIKE ?').bind(month + '-%').all()).results as any[]).map((r) => [r.staff_id + '|' + r.day, r.shift_type_id]));
    const lv = (await db.prepare('SELECT staff_id, day, type FROM leaves WHERE day LIKE ?').bind(month + '-%').all()).results as any[];
    const [y, mo] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const rows = staff.map((s) => {
      const days: any[] = [];
      for (let d = 1; d <= last; d++) {
        const day = `${month}-${String(d).padStart(2, '0')}`;
        const l = lv.find((x) => x.staff_id === s.id && x.day === day);
        const e = effective(s, day, ros, types);
        days.push({ day, dow: dow(day), leave: l ? l.type : '', work: e.work, type: e.ty ? e.ty.id : 0, start: e.start, end: e.end, custom: e.custom });
      }
      return { id: s.id, name: s.name, me: s.id === c.staffId, default: { start: s.shift_start, end: s.shift_end }, days };
    });
    return json({ ok: true, month, today: dayOf(nowSec()), canEdit: can('roster'), types: typeRows, staff: rows });
  }

  // ---- management (attendance permission) ----
  if (!route.startsWith('admin/att/')) return null;
  if (['admin/att/shifttype', 'admin/att/shifttype/delete', 'admin/att/roster/set'].includes(route) ? !can('roster') : !can('attendance')) return deny();

  // admin correction: move a clock-out, or add the missing one. Every change is logged.
  if (route === 'admin/att/edit') {
    if (!can('attedit')) return deny();
    const time = clean(body.time, 5), reason = clean(body.reason, 200);
    if (!validTime(time) || !reason) return json({ ok: false, error: 'invalid' }, 422);
    const p = await db.prepare('SELECT id, staff_id, day, kind, at, site_id FROM attendance WHERE id = ?').bind(Number(body.out_id) || Number(body.in_id) || 0).first<any>();
    if (!p || p.kind !== (Number(body.out_id) ? 'out' : 'in')) return json({ ok: false, error: 'not_found' }, 404);
    const at = Math.floor(Date.parse(`${p.day}T${time}:00+07:00`) / 1000);
    if (at > nowSec()) return json({ ok: false, error: 'future' }, 422);
    const list = (await db.prepare('SELECT id, kind, at FROM attendance WHERE staff_id = ? AND day = ? ORDER BY at, id').bind(p.staff_id, p.day).all()).results as any[];
    const i = list.findIndex((x) => x.id === p.id);
    const inRow = p.kind === 'in' ? p : list[i - 1];
    const next = list[i + 1];
    if (p.kind === 'in' && next?.kind === 'out') return json({ ok: false, error: 'has_out' }, 409);
    if ((inRow && at <= inRow.at) || (next && at >= next.at)) return json({ ok: false, error: 'order' }, 422);
    let punchId = p.id as number;
    if (p.kind === 'out') {
      await db.prepare('UPDATE attendance SET at = ?, manual = 1 WHERE id = ?').bind(at, p.id).run();
    } else {
      const r = await db.prepare("INSERT INTO attendance (staff_id, day, kind, at, lat, lng, accuracy, distance, site_id, late_min, selfie, manual) VALUES (?,?,'out',?,0,0,0,0,?,0,'',1)").bind(p.staff_id, p.day, at, p.site_id).run();
      punchId = Number(r.meta.last_row_id);
    }
    await db.prepare('INSERT INTO att_edits (staff_id, day, punch_id, old_at, new_at, reason, edited_by, edited_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(p.staff_id, p.day, punchId, p.kind === 'out' ? p.at : null, at, reason, c.me.name, nowSec()).run();
    return json({ ok: true });
  }

  if (route === 'admin/att/settings') {
    const sites = (await db.prepare('SELECT id, name, lat, lng, radius FROM att_sites ORDER BY id').all()).results;
    const staff = (await db.prepare('SELECT id, name, username, site_id, shift_start, shift_end, workdays FROM staff_users ORDER BY id').all()).results;
    return json({ ok: true, sites, staff });
  }
  if (route === 'admin/att/site') {
    const name = clean(body.name, 60), lat = Number(body.lat), lng = Number(body.lng), radius = Math.round(Number(body.radius));
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !(radius >= 30 && radius <= 1000)) return json({ ok: false, error: 'invalid' }, 422);
    if (Number(body.id)) await db.prepare('UPDATE att_sites SET name = ?, lat = ?, lng = ?, radius = ? WHERE id = ?').bind(name, lat, lng, radius, Number(body.id)).run();
    else await db.prepare('INSERT INTO att_sites (name, lat, lng, radius) VALUES (?,?,?,?)').bind(name, lat, lng, radius).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/site/delete') {
    await db.prepare('UPDATE staff_users SET site_id = NULL WHERE site_id = ?').bind(Number(body.id)).run();
    await db.prepare('DELETE FROM att_sites WHERE id = ?').bind(Number(body.id)).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/shift') {
    const start = clean(body.shift_start, 5), end = clean(body.shift_end, 5);
    const days = (Array.isArray(body.workdays) ? body.workdays : []).map(Number).filter((d: number) => d >= 0 && d <= 6);
    const site = body.site_id ? Number(body.site_id) : null;
    if (!Number(body.id) || !validTime(start) || !validTime(end) || toMin(end) <= toMin(start)) return json({ ok: false, error: 'invalid' }, 422);
    if (site && !(await db.prepare('SELECT 1 FROM att_sites WHERE id = ?').bind(site).first())) return json({ ok: false, error: 'invalid' }, 422);
    await db.prepare('UPDATE staff_users SET site_id = ?, shift_start = ?, shift_end = ?, workdays = ? WHERE id = ?')
      .bind(site, start, end, [...new Set(days)].sort().join(','), Number(body.id)).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/shifttype') {
    const name = clean(body.name, 30), short = clean(body.short, 2), a = clean(body.shift_start, 5), b = clean(body.shift_end, 5), color = clean(body.color, 7);
    if (!name || !short || !validTime(a) || !validTime(b) || toMin(b) <= toMin(a) || !/^#[0-9a-fA-F]{6}$/.test(color)) return json({ ok: false, error: 'invalid' }, 422);
    if (Number(body.id)) await db.prepare('UPDATE shift_types SET name = ?, short = ?, shift_start = ?, shift_end = ?, color = ? WHERE id = ?').bind(name, short, a, b, color, Number(body.id)).run();
    else await db.prepare('INSERT INTO shift_types (name, short, shift_start, shift_end, color) VALUES (?,?,?,?,?)').bind(name, short, a, b, color).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/shifttype/delete') {
    await db.prepare('DELETE FROM roster WHERE shift_type_id = ?').bind(Number(body.id)).run();
    await db.prepare('DELETE FROM shift_types WHERE id = ?').bind(Number(body.id)).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/roster/set') {
    // shift_type_id: null = back to the default weekly pattern, 0 = day off, n = that shift
    if (Array.isArray(body.cells)) {
      // arbitrary picked cells: [{ staff_id, day }]
      const cells = body.cells.slice(0, 600).map((x: any) => ({ id: Number(x?.staff_id), day: clean(x?.day, 10) })).filter((x: any) => x.id > 0 && validDay(x.day));
      if (!cells.length) return json({ ok: false, error: 'invalid' }, 422);
      const t2 = body.shift_type_id === null || body.shift_type_id === undefined || body.shift_type_id === '' ? null : Number(body.shift_type_id);
      if (t2) if (!(await db.prepare('SELECT 1 FROM shift_types WHERE id = ?').bind(t2).first())) return json({ ok: false, error: 'invalid' }, 422);
      const st2 = cells.map((x: any) => (t2 === null ? db.prepare('DELETE FROM roster WHERE staff_id = ? AND day = ?').bind(x.id, x.day) : db.prepare('INSERT OR REPLACE INTO roster (staff_id, day, shift_type_id) VALUES (?,?,?)').bind(x.id, x.day, t2)));
      for (let i = 0; i < st2.length; i += 90) await db.batch(st2.slice(i, i + 90));
      return json({ ok: true, changed: st2.length });
    }
    const from = clean(body.from, 10), to = clean(body.to || body.from, 10);
    const ids = (Array.isArray(body.staff_ids) ? body.staff_ids : []).map(Number).filter((n: number) => n > 0).slice(0, 200);
    if (!validDay(from) || !validDay(to) || to < from || !ids.length) return json({ ok: false, error: 'invalid' }, 422);
    const span = (Date.parse(to) - Date.parse(from)) / 86400000;
    if (span > 62) return json({ ok: false, error: 'range' }, 422);
    const t = body.shift_type_id === null || body.shift_type_id === undefined || body.shift_type_id === '' ? null : Number(body.shift_type_id);
    if (t) if (!(await db.prepare('SELECT 1 FROM shift_types WHERE id = ?').bind(t).first())) return json({ ok: false, error: 'invalid' }, 422);
    const stmts = [];
    for (const id of ids) {
      for (let i = 0; i <= span; i++) {
        const day = new Date(Date.parse(from) + i * 86400000).toISOString().slice(0, 10);
        stmts.push(t === null ? db.prepare('DELETE FROM roster WHERE staff_id = ? AND day = ?').bind(id, day) : db.prepare('INSERT OR REPLACE INTO roster (staff_id, day, shift_type_id) VALUES (?,?,?)').bind(id, day, t));
      }
    }
    for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
    return json({ ok: true, changed: stmts.length });
  }
  if (route === 'admin/att/leave') {
    const day = clean(body.day, 10), type = clean(body.type, 20);
    if (!Number(body.staff_id) || !validDay(day) || !LEAVE_TYPES.includes(type)) return json({ ok: false, error: 'invalid' }, 422);
    await db.prepare('INSERT OR REPLACE INTO leaves (staff_id, day, type, note, created_by) VALUES (?,?,?,?,?)').bind(Number(body.staff_id), day, type, clean(body.note, 200), c.me.name).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/leave/delete') {
    await db.prepare('DELETE FROM leaves WHERE id = ?').bind(Number(body.id)).run();
    return json({ ok: true });
  }
  if (route === 'admin/att/selfie') {
    const r = await db.prepare('SELECT selfie, lat, lng FROM attendance WHERE id = ?').bind(Number(body.id)).first<any>();
    return json({ ok: !!r, selfie: r?.selfie || '', lat: r?.lat, lng: r?.lng });
  }
  if (route === 'admin/att/report') {
    const month = clean(body.month, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ ok: false, error: 'invalid' }, 422);
    const one = Number(body.id) || 0;
    const anySite = !!(await db.prepare('SELECT 1 FROM att_sites').first());
    const staff = (await db.prepare('SELECT u.id, u.name, u.username, u.shift_start, u.shift_end, u.workdays, u.site_id, u.created_at, r.name AS role FROM staff_users u LEFT JOIN roles r ON r.id = u.role_id' + (one ? ' WHERE u.id = ?' : ' ORDER BY u.id')).bind(...(one ? [one] : [])).all()).results as any[];
    const att = (await db.prepare('SELECT id, staff_id, day, kind, at, late_min, distance, accuracy, lat, lng, manual FROM attendance WHERE day LIKE ?' + (one ? ' AND staff_id = ?' : '') + ' ORDER BY at, id').bind(month + '-%', ...(one ? [one] : [])).all()).results as any[];
    const lv = (await db.prepare('SELECT id, staff_id, day, type, note FROM leaves WHERE day LIKE ?' + (one ? ' AND staff_id = ?' : '')).bind(month + '-%', ...(one ? [one] : [])).all()).results as any[];
    const types = typeMap((await db.prepare('SELECT id, name, short, shift_start, shift_end, color FROM shift_types').all()).results as any[]);
    const ros = new Map<string, number>(((await db.prepare('SELECT staff_id, day, shift_type_id FROM roster WHERE day LIKE ?' + (one ? ' AND staff_id = ?' : '')).bind(month + '-%', ...(one ? [one] : [])).all()).results as any[]).map((r) => [r.staff_id + '|' + r.day, r.shift_type_id]));
    const today = dayOf(nowSec());
    const [y, m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const out = staff.map((s) => {
      const wd = String(s.workdays).split(',').filter(Boolean).map(Number);
      const created = dayOf(s.created_at);
      const tot = { present: 0, late: 0, absent: 0, leave: 0, early: 0 };
      const days: any[] = [];
      for (let d = 1; d <= last; d++) {
        const day = `${month}-${String(d).padStart(2, '0')}`;
        const i = att.find((a) => a.staff_id === s.id && a.day === day && a.kind === 'in');
        const ps = att.filter((a) => a.staff_id === s.id && a.day === day);
        const o = [...ps].reverse().find((a) => a.kind === 'out');
        const l = lv.find((a) => a.staff_id === s.id && a.day === day);
        const eff = effective(s, day, ros, types);
        const work = eff.work;
        const endMin = toMin(eff.end || s.shift_end);
        let status = '';
        if (l) { status = 'leave'; tot.leave++; }
        else if (i) {
          status = i.late_min > GRACE_MIN ? 'late' : 'present'; tot.present++;
          if (status === 'late') tot.late++;
          if (o && minOfDay(o.at) < endMin) tot.early++;
        } else if (work && day < today && day >= created) { status = 'absent'; tot.absent++; }
        if (!status && !i && !o) continue;
        days.push({
          day, status,
          in: i && { id: i.id, at: i.at, late: i.late_min, distance: i.distance, accuracy: i.accuracy, lat: i.lat, lng: i.lng },
          out: o && { id: o.id, manual: !!o.manual, at: o.at, distance: o.distance, lat: o.lat, lng: o.lng, early: minOfDay(o.at) < endMin },
          rounds: ps.filter((a) => a.kind === 'in').length,
          punches: ps.map((a) => ({ manual: !!a.manual, id: a.id, kind: a.kind, at: a.at, distance: a.distance, lat: a.lat, lng: a.lng })),
          leave: l && { id: l.id, type: l.type, note: l.note },
        });
      }
      return { id: s.id, name: s.name, username: s.username, role: s.role, workdays: s.workdays, shift: `${s.shift_start}-${s.shift_end}`, configured: !!s.site_id || anySite, tot, days };
    });
    if (one) {
      const st = staff[0];
      const site = st?.site_id ? await db.prepare('SELECT name, lat, lng, radius FROM att_sites WHERE id = ?').bind(st.site_id).first<any>() : null;
      const from = Math.floor(Date.parse(month + '-01T00:00:00+07:00') / 1000), to = Math.floor(Date.parse(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7) + '-01T00:00:00+07:00') / 1000);
      const attempts = (await db.prepare('SELECT at, kind, reason, distance, accuracy, lat, lng FROM att_attempts WHERE staff_id = ? AND at >= ? AND at < ? ORDER BY at DESC LIMIT 100').bind(one, from, to).all()).results;
      const edits = (await db.prepare('SELECT day, old_at, new_at, reason, edited_by, edited_at FROM att_edits WHERE staff_id = ? AND day LIKE ? ORDER BY edited_at DESC').bind(one, month + '-%').all()).results;
      return json({ ok: true, month, grace: GRACE_MIN, staff: out, site, attempts, edits });
    }
    return json({ ok: true, month, grace: GRACE_MIN, staff: out });
  }
  return null;
}

export { GRACE_MIN, dayOf, minOfDay, toMin, effective, typeMap };
