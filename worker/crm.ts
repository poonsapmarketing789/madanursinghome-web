// Customer database: enquiries followed to admission, plus resident stay dates, for analysis (D1).
import { Env, json, clean } from './util';

const BRANCHES = ['สาขาพาน เชียงราย', 'สาขาสันทราย เชียงใหม่'];
const STATUS = ['new', 'contacted', 'visit', 'admitted', 'lost'];
const nowSec = () => Math.floor(Date.now() / 1000);
const day = (v: unknown) => {
  const s = clean(v, 10);
  return !s || (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))) ? s : null;
};

interface Ctx { can: (p: string) => boolean; body: any; me: { name: string } }

export async function handleCrm(env: Env, route: string, c: Ctx): Promise<Response | null> {
  const db = env.DB!;
  const body = c.body || {};
  const ok = (extra: Record<string, unknown> = {}) => json({ ok: true, ...extra });
  const bad = (error = 'invalid', status = 422) => json({ ok: false, error }, status);
  if (!c.can('crm')) return bad('forbidden', 403);

  if (route === 'admin/crm/list') {
    const leads = (await db.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 1000').all()).results;
    const logs = (await db.prepare('SELECT lead_id, at, by_name, text FROM lead_logs ORDER BY at DESC LIMIT 2000').all()).results;
    const residents = (await db.prepare('SELECT r.id, r.name, r.branch, r.room, r.program, r.admitted_on, r.discharged_on, r.source, r.created_at, (SELECT COUNT(*) FROM family_users f WHERE f.resident_id = r.id) AS families FROM residents r ORDER BY r.name').all()).results;
    return ok({ today: new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), branches: BRANCHES, leads, logs, residents });
  }
  if (route === 'admin/crm/lead') {
    const name = clean(body.name, 80), status = clean(body.status, 10) || 'new', follow = day(body.next_follow), branch = clean(body.branch, 60);
    if (!name || !STATUS.includes(status) || follow === null) return bad();
    const v = [name, clean(body.phone, 30), branch, clean(body.relation, 60), clean(body.detail, 300), clean(body.source, 40), status, status === 'lost' ? clean(body.lost_reason, 200) : '', follow];
    if (Number(body.id)) {
      await db.prepare('UPDATE leads SET name = ?, phone = ?, branch = ?, relation = ?, detail = ?, source = ?, status = ?, lost_reason = ?, next_follow = ?, updated_at = ? WHERE id = ?').bind(...v, nowSec(), Number(body.id)).run();
    } else {
      await db.prepare('INSERT INTO leads (name, phone, branch, relation, detail, source, status, lost_reason, next_follow, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(...v, nowSec(), nowSec()).run();
    }
    return ok();
  }
  if (route === 'admin/crm/lead/log') {
    const text = clean(body.text, 300), id = Number(body.id) || 0;
    if (!text || !(await db.prepare('SELECT 1 FROM leads WHERE id = ?').bind(id).first())) return bad();
    await db.prepare('INSERT INTO lead_logs (lead_id, at, by_name, text) VALUES (?,?,?,?)').bind(id, nowSec(), c.me.name, text).run();
    return ok();
  }
  if (route === 'admin/crm/lead/delete') {
    await db.prepare('DELETE FROM lead_logs WHERE lead_id = ?').bind(Number(body.id)).run();
    await db.prepare('DELETE FROM leads WHERE id = ?').bind(Number(body.id)).run();
    return ok();
  }
  if (route === 'admin/crm/resident') {
    const a = day(body.admitted_on), d = day(body.discharged_on);
    if (a === null || d === null || (a && d && d < a)) return bad();
    await db.prepare('UPDATE residents SET admitted_on = ?, discharged_on = ?, source = ? WHERE id = ?').bind(a, d, clean(body.source, 40), Number(body.id)).run();
    return ok();
  }
  return null;
}
