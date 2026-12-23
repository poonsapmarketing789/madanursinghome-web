// Family portal + staff admin API (D1). Families sign in with phone + access code created by staff.
import { cleanCare, careRows } from '../src/data/care';
import { webPushResidentFamilies, pushConfigured } from './webpush';
import { notifyResidentFamilies, profileName, pushText } from './line';
import { handleAttendance } from './attendance';
import { handlePayroll } from './payroll';
import { handleStock, stockAlerts } from './stock';
import { handleCrm } from './crm';
import { handleSchool, handleStudent } from './school';
import { Env, json, clean, sameOrigin, rateOk, randomHex, sha256, pbkdf2, timingSafeEqual, getCookie, setCookie } from './util';

const FAMILY_COOKIE = 'mada_f';
const ADMIN_COOKIE = 'mada_a';
const KINDS = ['daily', 'health', 'activity', 'meal', 'appointment', 'notice'];
export const PERMS = ['residents', 'family', 'updates', 'staff', 'roles', 'attendance', 'stats', 'checkin', 'schedule', 'roster', 'payslip', 'payroll', 'attedit', 'stock', 'supplies', 'crm', 'students', 'stuedit', 'stuclass', 'stufee', 'stugrade', 'stuadmin'];
const BRANCHES = ['สาขาพาน เชียงราย', 'สาขาสันทราย เชียงใหม่'];

const normPhone = (p: string) => p.replace(/^\+66/, '0').replace(/\D/g, '');
const newCode = () => {
  // 8 chars, no look-alikes (0/O, 1/I/L)
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
};
const nowSec = () => Math.floor(Date.now() / 1000);

async function makeSession(env: Env, role: 'family' | 'admin', familyId: number | null, ttlSec: number, staffId: number | null = null) {
  const token = randomHex(32);
  await env.DB!.prepare('INSERT INTO sessions (token_hash, role, family_id, expires, staff_id) VALUES (?,?,?,?,?)')
    .bind(await sha256(token), role, familyId, nowSec() + ttlSec, staffId)
    .run();
  return token;
}

async function readSession(env: Env, req: Request, role: 'family' | 'admin') {
  const token = getCookie(req, role === 'family' ? FAMILY_COOKIE : ADMIN_COOKIE);
  if (!token) return null;
  const row = await env.DB!.prepare('SELECT family_id, expires, role, staff_id FROM sessions WHERE token_hash = ?')
    .bind(await sha256(token))
    .first<{ family_id: number | null; expires: number; role: string; staff_id: number | null }>();
  if (!row || row.role !== role || row.expires < nowSec()) return null;
  return row;
}

async function dropSession(env: Env, req: Request, cookie: string) {
  const token = getCookie(req, cookie);
  if (token) await env.DB!.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
}

export async function handlePortal(req: Request, env: Env, base: string, route: string): Promise<Response> {
  if (!env.DB) return json({ ok: false, error: 'not_configured' }, 503);
  const cookiePath = base || '/';
  const isPost = req.method === 'POST';
  if (isPost && !sameOrigin(req)) return json({ ok: false, error: 'origin' }, 403);

  // opportunistic cleanup of expired sessions
  if (Math.random() < 0.05) await env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(nowSec()).run();

  let body: any = {};
  if (isPost) body = await req.json().catch(() => ({}));

  // ---------- students (Uppathum school) ----------
  if (route.startsWith('student/')) return handleStudent(req, env, cookiePath, route, body);

  // ---------- family ----------
  if (route === 'portal/login' && isPost) {
    if (!(await rateOk(env.RL_LOGIN, req, ':f'))) return json({ ok: false, error: 'rate' }, 429);
    const phone = normPhone(clean(body.phone, 30));
    const code = clean(body.code, 20).toUpperCase().replace(/\s/g, '');
    const u = await env.DB.prepare('SELECT id, salt, hash, failed, locked_until FROM family_users WHERE phone = ?')
      .bind(phone)
      .first<{ id: number; salt: string; hash: string; failed: number; locked_until: number }>();
    const now = nowSec();
    if (u && u.locked_until > now) return json({ ok: false, error: 'locked' }, 429);
    // always do the hash work so timing does not reveal whether the phone exists
    const calc = await pbkdf2(code, u?.salt || '00'.repeat(16));
    if (!u || !timingSafeEqual(calc, u.hash)) {
      if (u) {
        const failed = u.failed + 1;
        await env.DB.prepare('UPDATE family_users SET failed = ?, locked_until = ? WHERE id = ?')
          .bind(failed >= 5 ? 0 : failed, failed >= 5 ? now + 900 : 0, u.id)
          .run();
      }
      return json({ ok: false, error: 'invalid' }, 401);
    }
    await env.DB.prepare('UPDATE family_users SET failed = 0, locked_until = 0 WHERE id = ?').bind(u.id).run();
    const token = await makeSession(env, 'family', u.id, 7 * 86400);
    return json({ ok: true }, 200, { 'set-cookie': setCookie(FAMILY_COOKIE, token, 7 * 86400, cookiePath) });
  }

  if (route === 'portal/logout' && isPost) {
    await dropSession(env, req, FAMILY_COOKIE);
    return json({ ok: true }, 200, { 'set-cookie': setCookie(FAMILY_COOKIE, '', 0, cookiePath) });
  }

  if (route === 'portal/me') {
    const s = await readSession(env, req, 'family');
    if (!s || !s.family_id) return json({ ok: false, error: 'auth' }, 401);
    const fam = await env.DB.prepare(
      'SELECT f.name AS family_name, r.id AS rid, r.name, r.branch, r.room, r.program FROM family_users f JOIN residents r ON r.id = f.resident_id WHERE f.id = ?',
    )
      .bind(s.family_id)
      .first<any>();
    if (!fam) return json({ ok: false, error: 'auth' }, 401);
    const ups = await env.DB.prepare('SELECT id, kind, body, vitals, data, created_at FROM updates WHERE resident_id = ? ORDER BY created_at DESC LIMIT 100')
      .bind(fam.rid)
      .all();
    return json({
      ok: true,
      family: fam.family_name,
      resident: { name: fam.name, branch: fam.branch, room: fam.room, program: fam.program },
      updates: ups.results,
    });
  }

  // ---- web push (family devices) ----
  if (route === 'portal/push/key') return json({ ok: pushConfigured(env), key: env.VAPID_PUBLIC_KEY || '' });
  if (route === 'portal/push/subscribe' && isPost) {
    const s = await readSession(env, req, 'family');
    if (!s || !s.family_id) return json({ ok: false, error: 'auth' }, 401);
    const endpoint = clean(body.endpoint, 600);
    const p256dh = clean(body.p256dh, 200);
    const auth = clean(body.auth, 100);
    if (!endpoint.startsWith('https://') || !p256dh || !auth) return json({ ok: false, error: 'invalid' }, 422);
    await env.DB.prepare('INSERT OR REPLACE INTO push_subs (endpoint, family_id, p256dh, auth, created_at) VALUES (?,?,?,?,?)')
      .bind(endpoint, s.family_id, p256dh, auth, nowSec())
      .run();
    return json({ ok: true });
  }
  if (route === 'portal/push/unsubscribe' && isPost) {
    const s = await readSession(env, req, 'family');
    if (!s || !s.family_id) return json({ ok: false, error: 'auth' }, 401);
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND family_id = ?').bind(clean(body.endpoint, 600), s.family_id).run();
    return json({ ok: true });
  }

  // ---------- staff admin ----------
  if (route === 'admin/login' && isPost) {
    if (!(await rateOk(env.RL_LOGIN, req, ':a'))) return json({ ok: false, error: 'rate' }, 429);
    const username = clean(body.username, 40).toLowerCase();
    const password = clean(body.password, 200);
    let staffId: number | null = null;
    if (!username || username === 'admin') {
      // master account: password held in the ADMIN_PASSWORD secret
      if (!env.ADMIN_PASSWORD) return json({ ok: false, error: 'not_configured' }, 503);
      if (!timingSafeEqual(await sha256(password), await sha256(env.ADMIN_PASSWORD))) return json({ ok: false, error: 'invalid' }, 401);
      staffId = 0;
    } else {
      const u = await env.DB.prepare('SELECT id, salt, hash, failed, locked_until FROM staff_users WHERE username = ?')
        .bind(username)
        .first<{ id: number; salt: string; hash: string; failed: number; locked_until: number }>();
      if (u && u.locked_until > nowSec()) return json({ ok: false, error: 'locked' }, 429);
      const ok = u ? timingSafeEqual(await pbkdf2(password.toUpperCase(), u.salt), u.hash) || timingSafeEqual(await pbkdf2(password, u.salt), u.hash) : false;
      if (!u || !ok) {
        if (u) {
          const failed = u.failed + 1;
          await env.DB.prepare('UPDATE staff_users SET failed = ?, locked_until = ? WHERE id = ?')
            .bind(failed >= 5 ? 0 : failed, failed >= 5 ? nowSec() + 900 : 0, u.id)
            .run();
        }
        return json({ ok: false, error: 'invalid' }, 401);
      }
      await env.DB.prepare('UPDATE staff_users SET failed = 0, locked_until = 0 WHERE id = ?').bind(u.id).run();
      staffId = u.id;
    }
    const token = await makeSession(env, 'admin', null, 12 * 3600, staffId);
    return json({ ok: true }, 200, { 'set-cookie': setCookie(ADMIN_COOKIE, token, 12 * 3600, cookiePath) });
  }

  // ---- staff invite: public (the link itself is the credential) ----
  if (route === 'admin/invite/info') {
    if (!(await rateOk(env.RL_LOGIN, req, ':i'))) return json({ ok: false, error: 'rate' }, 429);
    const t = new URL(req.url).searchParams.get('t') || '';
    const inv = await env.DB.prepare('SELECT i.name, r.name AS role FROM staff_invites i JOIN roles r ON r.id = i.role_id WHERE i.token_hash = ? AND i.expires > ?')
      .bind(await sha256(t), nowSec())
      .first<{ name: string; role: string }>();
    if (!inv) return json({ ok: false, error: 'invalid_invite' }, 404);
    return json({ ok: true, name: inv.name, role: inv.role });
  }
  if (route === 'admin/invite/accept' && isPost) {
    if (!(await rateOk(env.RL_LOGIN, req, ':i'))) return json({ ok: false, error: 'rate' }, 429);
    const th = await sha256(clean(body.token, 100));
    const username = clean(body.username, 40).toLowerCase();
    const password = clean(body.password, 200);
    if (!/^[a-z0-9._-]{3,30}$/.test(username) || username === 'admin' || password.length < 8) return json({ ok: false, error: 'invalid' }, 422);
    const inv = await env.DB.prepare('SELECT name, role_id FROM staff_invites WHERE token_hash = ? AND expires > ?').bind(th, nowSec()).first<{ name: string; role_id: number }>();
    if (!inv) return json({ ok: false, error: 'invalid_invite' }, 404);
    if (await env.DB.prepare('SELECT id FROM staff_users WHERE username = ?').bind(username).first()) return json({ ok: false, error: 'username_taken' }, 409);
    // consume the invite first so a link can only be used once, even with parallel requests
    const used = await env.DB.prepare('DELETE FROM staff_invites WHERE token_hash = ?').bind(th).run();
    if (!used.meta.changes) return json({ ok: false, error: 'invalid_invite' }, 404);
    const salt = randomHex(16);
    await env.DB.prepare('INSERT INTO staff_users (username, name, role_id, salt, hash, created_at) VALUES (?,?,?,?,?,?)')
      .bind(username, inv.name, inv.role_id, salt, await pbkdf2(password, salt), nowSec())
      .run();
    return json({ ok: true });
  }

  if (route.startsWith('admin/')) {
    const s = await readSession(env, req, 'admin');
    if (!s) return json({ ok: false, error: 'auth' }, 401);

    // who is this and what may they do
    let me = { name: 'ผู้ดูแลระบบหลัก', username: 'admin', role: 'ผู้ดูแลระบบ', perms: [...PERMS] };
    if (s.staff_id) {
      const row = await env.DB.prepare(
        'SELECT u.name, u.username, r.name AS role, r.perms FROM staff_users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?',
      )
        .bind(s.staff_id)
        .first<{ name: string; username: string; role: string; perms: string }>();
      if (!row) return json({ ok: false, error: 'auth' }, 401);
      me = { name: row.name, username: row.username, role: row.role, perms: row.perms.split(',').filter(Boolean) };
    }
    const can = (p: string) => me.perms.includes(p);
    const deny = () => json({ ok: false, error: 'forbidden' }, 403);

    if (route === 'admin/logout' && isPost) {
      await dropSession(env, req, ADMIN_COOKIE);
      return json({ ok: true }, 200, { 'set-cookie': setCookie(ADMIN_COOKIE, '', 0, cookiePath) });
    }

    if (route === 'admin/me') return json({ ok: true, me });

    if (route.startsWith('admin/att/')) {
      if (!isPost && route !== 'admin/att/me' && route !== 'admin/att/settings') return json({ ok: false, error: 'method' }, 405);
      const r = await handleAttendance(env, route, { staffId: s.staff_id, can, body: isPost ? body : undefined, me });
      if (r) return r;
    }

    if (route.startsWith('admin/pay/')) {
      if (!isPost) return json({ ok: false, error: 'method' }, 405);
      const r = await handlePayroll(env, route, { staffId: s.staff_id, can, body, me });
      if (r) return r;
    }

    if (route.startsWith('admin/stock/') || route.startsWith('admin/supplies/') || route.startsWith('admin/crm/')) {
      if (!isPost) return json({ ok: false, error: 'method' }, 405);
      const handle = route.startsWith('admin/crm/') ? handleCrm : handleStock;
      const r = await handle(env, route, { can, body, me });
      if (r) return r;
    }

    if (route.startsWith('admin/school/')) {
      if (!isPost) return json({ ok: false, error: 'method' }, 405);
      const r = await handleSchool(env, route, { can, body, me });
      if (r) return r;
    }

    if (route === 'admin/overview') {
      if (!can('stats')) return deny();
      const db = env.DB;
      const now = nowSec();
      const today = new Date((now + 7 * 3600) * 1000).toISOString().slice(0, 10);
      const one = async (q: string, ...a: unknown[]) => Number((await db.prepare(q).bind(...a).first<{ n: number }>())?.n || 0);
      const all = async (q: string, ...a: unknown[]) => (await db.prepare(q).bind(...a).all()).results as any[];
      const residents = await one('SELECT COUNT(*) n FROM residents');
      const families = await one('SELECT COUNT(*) n FROM family_users');
      const noFamily = await one('SELECT COUNT(*) n FROM residents r WHERE NOT EXISTS (SELECT 1 FROM family_users f WHERE f.resident_id = r.id)');
      const staff = await one('SELECT COUNT(*) n FROM staff_users');
      const roles = await one('SELECT COUNT(*) n FROM roles');
      const byBranch = await all("SELECT COALESCE(NULLIF(branch,''),'ไม่ระบุ') AS k, COUNT(*) AS n FROM residents GROUP BY 1 ORDER BY n DESC");
      const byProgram = await all("SELECT COALESCE(NULLIF(program,''),'ไม่ระบุ') AS k, COUNT(*) AS n FROM residents GROUP BY 1 ORDER BY n DESC");
      const upTotal = await one('SELECT COUNT(*) n FROM updates');
      const up7 = await one('SELECT COUNT(*) n FROM updates WHERE created_at >= ?', now - 7 * 86400);
      const upToday = await one("SELECT COUNT(*) n FROM updates WHERE date(created_at + 25200, 'unixepoch') = ?", today);
      const byKind = await all('SELECT kind AS k, COUNT(*) AS n FROM updates WHERE created_at >= ? GROUP BY kind ORDER BY n DESC', now - 30 * 86400);
      const perDay = await all("SELECT date(created_at + 25200, 'unixepoch') AS d, COUNT(*) AS n FROM updates WHERE created_at >= ? GROUP BY 1 ORDER BY 1", now - 7 * 86400);
      const present = await one("SELECT COUNT(*) n FROM attendance WHERE day = ? AND kind = 'in'", today);
      const late = await one("SELECT COUNT(*) n FROM attendance WHERE day = ? AND kind = 'in' AND late_min > 10", today);
      const out = await one("SELECT COUNT(*) n FROM attendance WHERE day = ? AND kind = 'out'", today);
      const leave = await one('SELECT COUNT(*) n FROM leaves WHERE day = ?', today);
      const rejected = await one("SELECT COUNT(*) n FROM att_attempts WHERE at >= ?", now - 7 * 86400);
      const sites = await one('SELECT COUNT(*) n FROM att_sites');
      const noSite = await one('SELECT COUNT(*) n FROM staff_users WHERE site_id IS NULL');
      const alerts = await stockAlerts(env);
      const followups = await one("SELECT COUNT(*) n FROM leads WHERE next_follow != '' AND next_follow <= ? AND status NOT IN ('admitted','lost')", today);
      return json({ ok: true, alerts: { low: alerts.low.length, personal: alerts.personal.length, followups }, today, residents, families, noFamily, staff, roles, byBranch, byProgram, updates: { total: upTotal, week: up7, today: upToday, byKind, perDay }, att: { present, late, out, leave, rejected, sites, noSite } });
    }

    if (route === 'admin/data') {
      if (!['stats', 'residents', 'family', 'updates'].some(can)) return deny();
      const residents = (await env.DB.prepare('SELECT id, name, branch, room, program FROM residents ORDER BY id DESC').all()).results;
      const families = (await env.DB.prepare('SELECT id, resident_id, name, phone FROM family_users ORDER BY id').all()).results;
      const updates = (
        await env.DB.prepare('SELECT id, resident_id, kind, body, vitals, data, recorded_by, recorded_user, created_at FROM updates ORDER BY created_at DESC LIMIT 200').all()
      ).results;
      return json({ ok: true, residents, families, updates });
    }

    if (route === 'admin/resident' && isPost) {
      if (!can('residents')) return deny();
      const name = clean(body.name, 80);
      const branch = clean(body.branch, 60);
      if (!name || !BRANCHES.includes(branch)) return json({ ok: false, error: 'invalid' }, 422);
      const r = await env.DB.prepare('INSERT INTO residents (name, branch, room, program, created_at) VALUES (?,?,?,?,?)')
        .bind(name, branch, clean(body.room, 40), clean(body.program, 80), nowSec())
        .run();
      return json({ ok: true, id: r.meta.last_row_id });
    }

    if (route === 'admin/resident/update' && isPost) {
      if (!can('residents')) return deny();
      const name = clean(body.name, 80);
      const branch = clean(body.branch, 60);
      if (!Number(body.id) || !name || !BRANCHES.includes(branch)) return json({ ok: false, error: 'invalid' }, 422);
      await env.DB.prepare('UPDATE residents SET name = ?, branch = ?, room = ?, program = ? WHERE id = ?')
        .bind(name, branch, clean(body.room, 40), clean(body.program, 80), Number(body.id)).run();
      return json({ ok: true });
    }

    if (route === 'admin/resident/delete' && isPost) {
      if (!can('residents')) return deny();
      await env.DB.prepare('DELETE FROM sessions WHERE role = ? AND family_id IN (SELECT id FROM family_users WHERE resident_id = ?)')
        .bind('family', Number(body.id))
        .run();
      await env.DB.prepare('UPDATE line_contacts SET family_id = NULL WHERE family_id IN (SELECT id FROM family_users WHERE resident_id = ?)').bind(Number(body.id)).run();
      await env.DB.prepare('DELETE FROM push_subs WHERE family_id IN (SELECT id FROM family_users WHERE resident_id = ?)').bind(Number(body.id)).run();
      await env.DB.prepare('DELETE FROM family_users WHERE resident_id = ?').bind(Number(body.id)).run();
      await env.DB.prepare('DELETE FROM updates WHERE resident_id = ?').bind(Number(body.id)).run();
      await env.DB.prepare('DELETE FROM patient_supplies WHERE resident_id = ?').bind(Number(body.id)).run();
      await env.DB.prepare('DELETE FROM personal_items WHERE resident_id = ?').bind(Number(body.id)).run();
      await env.DB.prepare('DELETE FROM residents WHERE id = ?').bind(Number(body.id)).run();
      return json({ ok: true });
    }

    if (route === 'admin/family' && isPost) {
      if (!can('family')) return deny();
      const rid = Number(body.resident_id);
      const name = clean(body.name, 80);
      const phone = normPhone(clean(body.phone, 30));
      if (!rid || !name || phone.length < 9 || phone.length > 10) return json({ ok: false, error: 'invalid' }, 422);
      const exists = await env.DB.prepare('SELECT id FROM family_users WHERE phone = ?').bind(phone).first();
      if (exists) return json({ ok: false, error: 'phone_taken' }, 409);
      const code = newCode();
      const salt = randomHex(16);
      await env.DB.prepare('INSERT INTO family_users (resident_id, name, phone, salt, hash, created_at) VALUES (?,?,?,?,?,?)')
        .bind(rid, name, phone, salt, await pbkdf2(code, salt), nowSec())
        .run();
      return json({ ok: true, code }); // shown to staff once
    }

    if (route === 'admin/family/update' && isPost) {
      if (!can('family')) return deny();
      const id = Number(body.id);
      const name = clean(body.name, 80);
      const phone = normPhone(clean(body.phone, 30));
      const rid = Number(body.resident_id);
      if (!id || !rid || !name || phone.length < 9 || phone.length > 10) return json({ ok: false, error: 'invalid' }, 422);
      const dup = await env.DB.prepare('SELECT id FROM family_users WHERE phone = ? AND id != ?').bind(phone, id).first();
      if (dup) return json({ ok: false, error: 'phone_taken' }, 409);
      if (!(await env.DB.prepare('SELECT id FROM residents WHERE id = ?').bind(rid).first())) return json({ ok: false, error: 'invalid' }, 422);
      await env.DB.prepare('UPDATE family_users SET name = ?, phone = ?, resident_id = ? WHERE id = ?').bind(name, phone, rid, id).run();
      return json({ ok: true });
    }

    if (route === 'admin/family/reset' && isPost) {
      if (!can('family')) return deny();
      const id = Number(body.id);
      const code = newCode();
      const salt = randomHex(16);
      await env.DB.prepare('UPDATE family_users SET salt = ?, hash = ?, failed = 0, locked_until = 0 WHERE id = ?')
        .bind(salt, await pbkdf2(code, salt), id)
        .run();
      await env.DB.prepare('DELETE FROM sessions WHERE role = ? AND family_id = ?').bind('family', id).run();
      return json({ ok: true, code });
    }

    if (route === 'admin/family/delete' && isPost) {
      if (!can('family')) return deny();
      const id = Number(body.id);
      await env.DB.prepare('DELETE FROM sessions WHERE role = ? AND family_id = ?').bind('family', id).run();
      await env.DB.prepare('UPDATE line_contacts SET family_id = NULL WHERE family_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM push_subs WHERE family_id = ?').bind(id).run();
      await env.DB.prepare('DELETE FROM family_users WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    if (route === 'admin/update' && isPost) {
      if (!can('updates')) return deny();
      const rid = Number(body.resident_id);
      const kind = clean(body.kind, 20);
      const text = clean(body.body, 1500);
      const care = cleanCare(body.data);
      if (!rid || !KINDS.includes(kind) || (!text && !Object.keys(care).length)) return json({ ok: false, error: 'invalid' }, 422);
      await env.DB.prepare('INSERT INTO updates (resident_id, kind, body, vitals, data, recorded_by, recorded_user, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .bind(rid, kind, text, clean(body.vitals, 200), Object.keys(care).length ? JSON.stringify(care) : '', me.name, me.username, nowSec())
        .run();
      const notified = await notifyResidentFamilies(env, rid, `${new URL(req.url).origin}${base}/portal/`, { kind, body: text, vitals: clean(body.vitals, 200), data: care });
      const rn = await env.DB.prepare('SELECT name FROM residents WHERE id = ?').bind(rid).first<{ name: string }>();
      const pushed = await webPushResidentFamilies(env, rid, {
        title: `MADA Nursinghome${rn ? ' · ' + rn.name : ''}`,
        body: [...careRows(care).map(([k, v]) => `${k} ${v}`), text].filter(Boolean).join(' · ').slice(0, 300),
        url: `${new URL(req.url).origin}${base}/portal/`,
      });
      return json({ ok: true, notified, pushed });
    }

    if (route === 'admin/update/delete' && isPost) {
      if (!can('updates')) return deny();
      await env.DB.prepare('DELETE FROM updates WHERE id = ?').bind(Number(body.id)).run();
      return json({ ok: true });
    }

    // ---- LINE contacts ----
    if (route === 'admin/line') {
      if (!can('family')) return deny();
      const rows = (
        await env.DB.prepare(
          'SELECT c.line_user_id AS id, c.display_name, c.family_id, c.notify, c.first_seen, f.name AS family_name, f.phone, r.name AS resident_name FROM line_contacts c LEFT JOIN family_users f ON f.id = c.family_id LEFT JOIN residents r ON r.id = f.resident_id ORDER BY c.first_seen DESC LIMIT 300',
        ).all()
      ).results;
      return json({ ok: true, contacts: rows, configured: !!env.LINE_CHANNEL_ACCESS_TOKEN });
    }
    if (route === 'admin/line/bind' && isPost) {
      if (!can('family')) return deny();
      const id = clean(body.id, 64);
      const fid = Number(body.family_id);
      const fam = await env.DB.prepare('SELECT id FROM family_users WHERE id = ?').bind(fid).first();
      const c = await env.DB.prepare('SELECT line_user_id FROM line_contacts WHERE line_user_id = ?').bind(id).first();
      if (!fam || !c) return json({ ok: false, error: 'not_found' }, 404);
      await env.DB.prepare('UPDATE line_contacts SET family_id = ?, notify = 1 WHERE line_user_id = ?').bind(fid, id).run();
      const nm = await profileName(env, id);
      if (nm) await env.DB.prepare("UPDATE line_contacts SET display_name = ? WHERE line_user_id = ? AND display_name = ''").bind(nm, id).run();
      await pushText(env, [id], 'MADA Nursinghome: เชื่อมบัญชีของคุณเรียบร้อยแล้วค่ะ ระบบจะแจ้งเตือนเมื่อมีบันทึกการดูแลใหม่ หากไม่ต้องการรับ พิมพ์ "เลิกรับ"');
      return json({ ok: true });
    }
    if (route === 'admin/line/unbind' && isPost) {
      if (!can('family')) return deny();
      await env.DB.prepare('UPDATE line_contacts SET family_id = NULL WHERE line_user_id = ?').bind(clean(body.id, 64)).run();
      return json({ ok: true });
    }

    // ---- positions (roles) ----
    if (route === 'admin/roles') {
      const rows = (
        await env.DB.prepare(
          'SELECT r.id, r.name, r.perms, r.builtin, (SELECT COUNT(*) FROM staff_users u WHERE u.role_id = r.id) AS users FROM roles r ORDER BY r.id',
        ).all()
      ).results as any[];
      return json({ ok: true, perms: PERMS, roles: rows.map((x) => ({ ...x, perms: String(x.perms).split(',').filter(Boolean) })) });
    }
    if (route === 'admin/role' && isPost) {
      if (!can('roles')) return deny();
      const name = clean(body.name, 40);
      const perms = (Array.isArray(body.perms) ? body.perms : []).filter((p: string) => PERMS.includes(p));
      if (!name) return json({ ok: false, error: 'invalid' }, 422);
      const id = Number(body.id) || 0;
      if (id) {
        const cur = await env.DB.prepare('SELECT builtin FROM roles WHERE id = ?').bind(id).first<{ builtin: number }>();
        if (!cur) return json({ ok: false, error: 'not_found' }, 404);
        if (cur.builtin) return json({ ok: false, error: 'builtin' }, 409);
        try {
          await env.DB.prepare('UPDATE roles SET name = ?, perms = ? WHERE id = ?').bind(name, perms.join(','), id).run();
        } catch {
          return json({ ok: false, error: 'name_taken' }, 409);
        }
        return json({ ok: true, id });
      }
      try {
        const r = await env.DB.prepare('INSERT INTO roles (name, perms, builtin, created_at) VALUES (?,?,0,?)').bind(name, perms.join(','), nowSec()).run();
        return json({ ok: true, id: r.meta.last_row_id });
      } catch {
        return json({ ok: false, error: 'name_taken' }, 409);
      }
    }
    if (route === 'admin/role/delete' && isPost) {
      if (!can('roles')) return deny();
      const id = Number(body.id);
      const cur = await env.DB.prepare('SELECT builtin, (SELECT COUNT(*) FROM staff_users WHERE role_id = ?) AS n FROM roles WHERE id = ?')
        .bind(id, id)
        .first<{ builtin: number; n: number }>();
      if (!cur) return json({ ok: false, error: 'not_found' }, 404);
      if (cur.builtin) return json({ ok: false, error: 'builtin' }, 409);
      if (cur.n) return json({ ok: false, error: 'in_use' }, 409);
      await env.DB.prepare('DELETE FROM roles WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    // ---- staff accounts ----
    if (route === 'admin/staff') {
      if (!can('stats') && !can('staff')) return deny();
      const rows = (
        await env.DB.prepare(
          'SELECT u.id, u.username, u.name, u.role_id, r.name AS role FROM staff_users u JOIN roles r ON r.id = u.role_id ORDER BY u.id',
        ).all()
      ).results;
      return json({ ok: true, staff: rows });
    }
    if (route === 'admin/staff/create' && isPost) {
      if (!can('staff')) return deny();
      const username = clean(body.username, 40).toLowerCase();
      const name = clean(body.name, 80);
      const roleId = Number(body.role_id);
      if (!/^[a-z0-9._-]{3,30}$/.test(username) || username === 'admin' || !name || !roleId) return json({ ok: false, error: 'invalid' }, 422);
      const role = await env.DB.prepare('SELECT id FROM roles WHERE id = ?').bind(roleId).first();
      if (!role) return json({ ok: false, error: 'invalid' }, 422);
      if (await env.DB.prepare('SELECT id FROM staff_users WHERE username = ?').bind(username).first()) return json({ ok: false, error: 'username_taken' }, 409);
      const code = newCode();
      const salt = randomHex(16);
      await env.DB.prepare('INSERT INTO staff_users (username, name, role_id, salt, hash, created_at) VALUES (?,?,?,?,?,?)')
        .bind(username, name, roleId, salt, await pbkdf2(code, salt), nowSec())
        .run();
      return json({ ok: true, code });
    }
    // ---- staff invitation links ----
    if (route === 'admin/invites') {
      if (!can('staff')) return deny();
      const rows = (
        await env.DB.prepare('SELECT i.token_hash AS id, i.name, r.name AS role, i.expires, i.created_by FROM staff_invites i JOIN roles r ON r.id = i.role_id WHERE i.expires > ? ORDER BY i.created_at DESC').bind(nowSec()).all()
      ).results;
      return json({ ok: true, invites: rows });
    }
    if (route === 'admin/invite/create' && isPost) {
      if (!can('staff')) return deny();
      const name = clean(body.name, 80);
      const roleId = Number(body.role_id);
      if (!name || !roleId || !(await env.DB.prepare('SELECT id FROM roles WHERE id = ?').bind(roleId).first())) return json({ ok: false, error: 'invalid' }, 422);
      const token = randomHex(24);
      const expires = nowSec() + 48 * 3600;
      await env.DB.prepare('INSERT INTO staff_invites (token_hash, name, role_id, created_by, created_at, expires) VALUES (?,?,?,?,?,?)')
        .bind(await sha256(token), name, roleId, me.name, nowSec(), expires)
        .run();
      return json({ ok: true, token, expires });
    }
    if (route === 'admin/invite/delete' && isPost) {
      if (!can('staff')) return deny();
      await env.DB.prepare('DELETE FROM staff_invites WHERE token_hash = ?').bind(clean(body.id, 100)).run();
      return json({ ok: true });
    }

    if (route === 'admin/staff/update' && isPost) {
      if (!can('staff')) return deny();
      const id = Number(body.id);
      const name = clean(body.name, 80);
      const username = clean(body.username, 40).toLowerCase();
      if (!id || !name || username === 'admin' || !/^[a-z0-9._-]{3,30}$/.test(username)) return json({ ok: false, error: 'invalid' }, 422);
      const dup = await env.DB.prepare('SELECT id FROM staff_users WHERE username = ? AND id != ?').bind(username, id).first();
      if (dup) return json({ ok: false, error: 'username_taken' }, 409);
      await env.DB.prepare('UPDATE staff_users SET name = ?, username = ? WHERE id = ?').bind(name, username, id).run();
      return json({ ok: true });
    }
    if (route === 'admin/staff/role' && isPost) {
      if (!can('staff')) return deny();
      await env.DB.prepare('UPDATE staff_users SET role_id = ? WHERE id = ? AND EXISTS (SELECT 1 FROM roles WHERE id = ?)')
        .bind(Number(body.role_id), Number(body.id), Number(body.role_id))
        .run();
      return json({ ok: true });
    }
    if (route === 'admin/staff/reset' && isPost) {
      if (!can('staff')) return deny();
      const id = Number(body.id);
      const code = newCode();
      const salt = randomHex(16);
      await env.DB.prepare('UPDATE staff_users SET salt = ?, hash = ?, failed = 0, locked_until = 0 WHERE id = ?').bind(salt, await pbkdf2(code, salt), id).run();
      await env.DB.prepare('DELETE FROM sessions WHERE role = ? AND staff_id = ?').bind('admin', id).run();
      return json({ ok: true, code });
    }
    if (route === 'admin/staff/delete' && isPost) {
      if (!can('staff')) return deny();
      const id = Number(body.id);
      if (id === s.staff_id) return json({ ok: false, error: 'self' }, 409);
      await env.DB.prepare('DELETE FROM sessions WHERE role = ? AND staff_id = ?').bind('admin', id).run();
      await env.DB.prepare('DELETE FROM staff_users WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }

  return json({ ok: false, error: 'not_found' }, 404);
}
