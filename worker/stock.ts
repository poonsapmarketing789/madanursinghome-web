// Centre stock, patient supplies (billed) and family-brought items, plus LINE alerts (D1).
import { Env, json, clean } from './util';
import { pushText } from './line';

const BRANCHES = ['สาขาพาน เชียงราย', 'สาขาสันทราย เชียงใหม่'];
const nowSec = () => Math.floor(Date.now() / 1000);
const bkkNow = () => new Date(Date.now() + 7 * 3600e3).toISOString(); // Bangkok wall clock
const num = (v: unknown) => {
  const n = Number(v);
  return v !== '' && v !== null && Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : null;
};

interface Ctx { can: (p: string) => boolean; body: any; me: { name: string } }

export const recipients = async (env: Env) =>
  ((await env.DB!.prepare('SELECT line_user_id AS id FROM alert_recipients').all()).results as { id: string }[]).map((r) => r.id);

export async function stockAlerts(env: Env, branch = '') {
  const db = env.DB!;
  const low = (await db.prepare("SELECT branch, name, unit, qty, min_qty FROM stock_items WHERE min_qty > 0 AND qty <= min_qty AND (? = '' OR branch = ?) ORDER BY branch, name").bind(branch, branch).all()).results as any[];
  const personal = (await db.prepare("SELECT r.name AS resident, p.name, p.unit, p.qty FROM personal_items p JOIN residents r ON r.id = p.resident_id WHERE p.min_qty > 0 AND p.qty <= p.min_qty AND (? = '' OR r.branch = ?) ORDER BY r.name").bind(branch, branch).all()).results as any[];
  return { low, personal };
}

async function alert(env: Env, lines: string[]) {
  const ids = await recipients(env);
  if (!ids.length) return false;
  const res = await pushText(env, ids, lines.join('\n').slice(0, 4900));
  return !!res?.ok;
}

// Called by the cron trigger: send the stock-check reminder once on each due day.
export async function runStockSchedule(env: Env) {
  if (!env.DB) return;
  const now = bkkNow();
  const day = now.slice(0, 10), time = now.slice(11, 16);
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
  const rows = (await env.DB.prepare("SELECT branch, freq, day, time, last_sent FROM stock_schedule WHERE freq != 'none'").all()).results as any[];
  for (const s of rows) {
    const due = s.freq === 'daily' || (s.freq === 'weekly' && s.day === weekday) || (s.freq === 'monthly' && s.day === Number(day.slice(8)));
    if (!due || time < s.time || s.last_sent === day) continue;
    const a = await stockAlerts(env, s.branch);
    const lines = [`📦 ถึงรอบเช็กสต็อก · ${s.branch}`];
    if (a.low.length) lines.push('', 'ของถึงขั้นต่ำ:', ...a.low.map((x) => `• ${x.name} เหลือ ${x.qty} ${x.unit}`));
    if (a.personal.length) lines.push('', 'ของส่วนตัวผู้ป่วยใกล้หมด:', ...a.personal.map((x) => `• ${x.resident}: ${x.name} เหลือ ${x.qty} ${x.unit}`));
    // mark only when delivered, so a failed push is retried on the next run
    if (await alert(env, lines)) await env.DB.prepare('UPDATE stock_schedule SET last_sent = ? WHERE branch = ?').bind(day, s.branch).run();
  }
}

// Apply a stock change and warn once when an item falls to its minimum.
async function move(env: Env, item: any, type: string, delta: number, note: string, by: string) {
  const db = env.DB!;
  const r = await db.prepare('UPDATE stock_items SET qty = ROUND(qty + ?, 2) WHERE id = ? AND qty + ? >= 0 RETURNING qty').bind(delta, item.id, delta).first<{ qty: number }>();
  if (!r) return false;
  await db.prepare('INSERT INTO stock_moves (item_id, at, type, delta, after, note, by_name) VALUES (?,?,?,?,?,?,?)').bind(item.id, nowSec(), type, delta, r.qty, note, by).run();
  if (item.min_qty > 0 && r.qty <= item.min_qty && r.qty - delta > item.min_qty)
    await alert(env, [`⚠️ ของใกล้หมด · ${item.branch}`, `${item.name} เหลือ ${r.qty} ${item.unit} (ขั้นต่ำ ${item.min_qty})`]);
  return true;
}

export async function handleStock(env: Env, route: string, c: Ctx): Promise<Response | null> {
  const db = env.DB!;
  const body = c.body || {};
  const ok = (extra: Record<string, unknown> = {}) => json({ ok: true, ...extra });
  const bad = (error = 'invalid', status = 422) => json({ ok: false, error }, status);
  if (!c.can(route.startsWith('admin/stock/') ? 'stock' : 'supplies')) return bad('forbidden', 403);
  const getItem = (id: unknown) => db.prepare('SELECT * FROM stock_items WHERE id = ?').bind(Number(id) || 0).first<any>();

  // ---------- stock ----------
  if (route === 'admin/stock/list') {
    const items = (await db.prepare('SELECT * FROM stock_items ORDER BY branch, name').all()).results;
    const moves = (await db.prepare('SELECT m.at, m.type, m.delta, m.after, m.note, m.by_name, i.name, i.unit, i.branch FROM stock_moves m JOIN stock_items i ON i.id = m.item_id ORDER BY m.at DESC, m.id DESC LIMIT 100').all()).results;
    const schedules = (await db.prepare('SELECT branch, freq, day, time, last_sent FROM stock_schedule').all()).results;
    const contacts = (await db.prepare('SELECT c.line_user_id AS id, c.display_name AS name, c.family_id, EXISTS (SELECT 1 FROM alert_recipients a WHERE a.line_user_id = c.line_user_id) AS selected FROM line_contacts c ORDER BY selected DESC, c.last_seen DESC LIMIT 100').all()).results;
    const personal = (await stockAlerts(env)).personal;
    return ok({ branches: BRANCHES, items, moves, schedules, contacts, personal, line: !!env.LINE_CHANNEL_ACCESS_TOKEN });
  }
  if (route === 'admin/stock/item') {
    const branch = clean(body.branch, 60), name = clean(body.name, 80), unit = clean(body.unit, 20) || 'ชิ้น';
    const price = num(body.price), min = num(body.min_qty);
    if (!BRANCHES.includes(branch) || !name || price === null || min === null) return bad();
    if (Number(body.id)) {
      await db.prepare('UPDATE stock_items SET branch = ?, name = ?, unit = ?, price = ?, min_qty = ? WHERE id = ?').bind(branch, name, unit, price, min, Number(body.id)).run();
      return ok();
    }
    const qty = num(body.qty || 0);
    if (qty === null) return bad();
    const r = await db.prepare('INSERT INTO stock_items (branch, name, unit, price, qty, min_qty) VALUES (?,?,?,?,?,?)').bind(branch, name, unit, price, qty, min).run();
    if (qty) await db.prepare("INSERT INTO stock_moves (item_id, at, type, delta, after, note, by_name) VALUES (?,?,'in',?,?,'ยอดตั้งต้น',?)").bind(r.meta.last_row_id, nowSec(), qty, qty, c.me.name).run();
    return ok();
  }
  if (route === 'admin/stock/item/delete') {
    await db.prepare('DELETE FROM stock_moves WHERE item_id = ?').bind(Number(body.id)).run();
    await db.prepare('DELETE FROM stock_items WHERE id = ?').bind(Number(body.id)).run();
    return ok(); // past patient charges keep their own copy of name and price
  }
  if (route === 'admin/stock/move') {
    const item = await getItem(body.item_id);
    const type = clean(body.type, 10), qty = num(body.qty), note = clean(body.note, 200);
    if (!item || qty === null || !['in', 'out', 'count'].includes(type) || (type !== 'count' && !qty)) return bad();
    const delta = type === 'in' ? qty : type === 'out' ? -qty : Math.round((qty - item.qty) * 100) / 100;
    if (!(await move(env, item, type, delta, note, c.me.name))) return bad('not_enough', 409);
    return ok();
  }
  if (route === 'admin/stock/schedule') {
    const branch = clean(body.branch, 60), freq = clean(body.freq, 10), time = clean(body.time, 5);
    const day = Math.round(Number(body.day) || 0);
    if (!BRANCHES.includes(branch) || !['none', 'daily', 'weekly', 'monthly'].includes(freq) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return bad();
    if ((freq === 'weekly' && (day < 0 || day > 6)) || (freq === 'monthly' && (day < 1 || day > 28))) return bad('day');
    await db.prepare("INSERT OR REPLACE INTO stock_schedule (branch, freq, day, time, last_sent) VALUES (?,?,?,?,'')").bind(branch, freq, day, time).run();
    return ok();
  }
  if (route === 'admin/stock/recipients') {
    const ids = (Array.isArray(body.ids) ? body.ids : []).map((x: unknown) => clean(x, 64)).filter(Boolean).slice(0, 20);
    await db.prepare('DELETE FROM alert_recipients').run();
    for (const id of ids) await db.prepare('INSERT OR IGNORE INTO alert_recipients (line_user_id) SELECT line_user_id FROM line_contacts WHERE line_user_id = ?').bind(id).run();
    return ok();
  }
  if (route === 'admin/stock/test') {
    return (await alert(env, ['✅ ทดสอบการแจ้งเตือนสต็อก MADA Nursinghome'])) ? ok() : bad('line', 502);
  }

  // ---------- patient supplies ----------
  if (route === 'admin/supplies/data') {
    const month = clean(body.month, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return bad();
    const residents = (await db.prepare('SELECT id, name, branch, room FROM residents ORDER BY name').all()).results;
    const items = (await db.prepare('SELECT id, branch, name, unit, price, qty FROM stock_items ORDER BY name').all()).results;
    const used = (await db.prepare('SELECT id, resident_id, name, unit, qty, price, day, note, by_name FROM patient_supplies WHERE day LIKE ? ORDER BY day DESC, id DESC').bind(month + '-%').all()).results;
    const personal = (await db.prepare('SELECT id, resident_id, name, unit, qty, min_qty, note FROM personal_items ORDER BY name').all()).results;
    return ok({ today: bkkNow().slice(0, 10), residents, items, used, personal });
  }
  if (route === 'admin/supplies/use') {
    const res = await db.prepare('SELECT id, branch FROM residents WHERE id = ?').bind(Number(body.resident_id) || 0).first<any>();
    const item = await getItem(body.item_id);
    const qty = num(body.qty);
    if (!res || !item || item.branch !== res.branch || !qty) return bad();
    const note = clean(body.note, 200);
    if (!(await move(env, item, 'use', -qty, note, c.me.name))) return bad('not_enough', 409);
    await db.prepare('INSERT INTO patient_supplies (resident_id, item_id, name, unit, qty, price, day, note, by_name) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(res.id, item.id, item.name, item.unit, qty, item.price, bkkNow().slice(0, 10), note, c.me.name).run();
    return ok();
  }
  if (route === 'admin/supplies/use/delete') {
    const row = await db.prepare('DELETE FROM patient_supplies WHERE id = ? RETURNING item_id, qty').bind(Number(body.id) || 0).first<any>();
    if (!row) return bad('not_found', 404);
    const item = await getItem(row.item_id);
    if (item) await move(env, item, 'return', row.qty, 'ยกเลิกการเบิก', c.me.name);
    return ok();
  }
  if (route === 'admin/supplies/personal') {
    const name = clean(body.name, 80), unit = clean(body.unit, 20) || 'ชิ้น', qty = num(body.qty), min = num(body.min_qty || 0), note = clean(body.note, 200);
    if (!name || qty === null || min === null) return bad();
    if (Number(body.id)) {
      await db.prepare('UPDATE personal_items SET name = ?, unit = ?, qty = ?, min_qty = ?, note = ?, updated_at = ? WHERE id = ?').bind(name, unit, qty, min, note, nowSec(), Number(body.id)).run();
    } else {
      if (!(await db.prepare('SELECT 1 FROM residents WHERE id = ?').bind(Number(body.resident_id) || 0).first())) return bad();
      await db.prepare('INSERT INTO personal_items (resident_id, name, unit, qty, min_qty, note, updated_at) VALUES (?,?,?,?,?,?,?)').bind(Number(body.resident_id), name, unit, qty, min, note, nowSec()).run();
    }
    return ok();
  }
  if (route === 'admin/supplies/personal/delete') {
    await db.prepare('DELETE FROM personal_items WHERE id = ?').bind(Number(body.id)).run();
    return ok();
  }
  return null;
}
