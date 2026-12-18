// Payroll: monthly slips from attendance + pay setup + manual items (D1).
import { Env, json, clean } from './util';
import { GRACE_MIN, dayOf, minOfDay, toMin, effective, typeMap } from './attendance';

const OT_RATE = 1.5;
const OT_MIN_DAY = 30; // minutes past shift end before a day counts as OT
const SSO_RATE = 0.05, SSO_CAP = 750;
const r2 = (n: number) => Math.round(n * 100) / 100;
const nowSec = () => Math.floor(Date.now() / 1000);
const okPeriod = (p: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p);

interface Ctx { staffId: number | null; can: (p: string) => boolean; body: any; me: { name: string } }
type Line = { label: string; amount: number };

async function compute(env: Env, period: string, onlyId = 0) {
  const db = env.DB!;
  const q = (sql: string, ...a: unknown[]) => db.prepare(sql).bind(...a).all().then((r) => r.results as any[]);
  const staff = await q('SELECT u.id, u.name, u.shift_start, u.shift_end, u.workdays, u.created_at, r.name AS role FROM staff_users u LEFT JOIN roles r ON r.id = u.role_id' + (onlyId ? ' WHERE u.id = ?' : ' ORDER BY u.id'), ...(onlyId ? [onlyId] : []));
  const like = period + '-%';
  const att = await q('SELECT staff_id, day, kind, at, late_min FROM attendance WHERE day LIKE ? ORDER BY at, id', like);
  const lv = await q('SELECT staff_id, day FROM leaves WHERE day LIKE ?', like);
  const types = typeMap(await q('SELECT id, name, short, shift_start, shift_end, color FROM shift_types'));
  const ros = new Map<string, number>((await q('SELECT staff_id, day, shift_type_id FROM roster WHERE day LIKE ?', like)).map((r) => [r.staff_id + '|' + r.day, r.shift_type_id]));
  const pay = new Map<number, any>((await q('SELECT staff_id, pay_type, rate, sso FROM staff_pay')).map((r) => [r.staff_id, r]));
  const adjs = await q('SELECT id, staff_id, kind, label, amount FROM payroll_adj WHERE period = ? ORDER BY id', period);
  const ots = new Map<number, number>((await q('SELECT staff_id, hours FROM payroll_ot WHERE period = ?', period)).map((r) => [r.staff_id, r.hours]));
  const today = dayOf(nowSec());
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();

  return staff.map((s) => {
    const cfg = pay.get(s.id) || { pay_type: 'month', rate: 0, sso: 1 };
    const created = dayOf(s.created_at);
    let present = 0, late = 0, lateMin = 0, absent = 0, leave = 0, workMin = 0, otMin = 0;
    for (let d = 1; d <= last; d++) {
      const day = `${period}-${String(d).padStart(2, '0')}`;
      const ps = att.filter((a) => a.staff_id === s.id && a.day === day);
      const fin = ps.find((a) => a.kind === 'in');
      const l = lv.some((a) => a.staff_id === s.id && a.day === day);
      const eff = effective(s, day, ros, types);
      let worked = 0, openAt = 0;
      for (const p of ps) { if (p.kind === 'in') openAt = p.at; else if (openAt) { worked += Math.max(0, Math.round((p.at - openAt) / 60)); openAt = 0; } }
      if (l) leave++;
      else if (fin) {
        present++; workMin += worked;
        if (fin.late_min > GRACE_MIN) { late++; lateMin += fin.late_min; }
        const lo = [...ps].reverse().find((a) => a.kind === 'out');
        if (eff.work && lo) { const over = minOfDay(lo.at) - toMin(eff.end || s.shift_end); if (over >= OT_MIN_DAY) otMin += over; }
        else if (!eff.work) otMin += worked;
      } else if (eff.work && day < today && day >= created) absent++;
    }
    const rate = Number(cfg.rate) || 0;
    const daily = cfg.pay_type === 'month' ? rate / 30 : cfg.pay_type === 'day' ? rate : rate * 8;
    const hourly = daily / 8;
    const earnings: Line[] = [], deductions: Line[] = [];
    let base = 0;
    if (cfg.pay_type === 'month') { base = rate; earnings.push({ label: 'เงินเดือน', amount: r2(rate) }); }
    else if (cfg.pay_type === 'day') { base = r2(present * rate); earnings.push({ label: `ค่าแรงรายวัน ${present} วัน × ${rate}`, amount: base }); }
    else { const h = workMin / 60; base = r2(h * rate); earnings.push({ label: `ค่าแรงรายชั่วโมง ${r2(h)} ชม. × ${rate}`, amount: base }); }
    const otAuto = r2(otMin / 60);
    const otHours = ots.has(s.id) ? ots.get(s.id)! : otAuto;
    const otPay = r2(otHours * hourly * OT_RATE);
    if (otPay) earnings.push({ label: `ค่าล่วงเวลา ${otHours} ชม. × ${r2(hourly * OT_RATE)}`, amount: otPay });
    const mine = adjs.filter((a) => a.staff_id === s.id);
    for (const a of mine) (a.kind === 'add' ? earnings : deductions).push({ label: a.label, amount: r2(a.amount) });
    let cut = 0;
    if (cfg.pay_type === 'month' && absent) { const v = r2(absent * daily); cut += v; deductions.unshift({ label: `ขาดงาน ${absent} วัน`, amount: v }); }
    if (cfg.pay_type !== 'hour' && lateMin) { const v = r2(lateMin * (daily / 480)); cut += v; deductions.unshift({ label: `มาสาย ${lateMin} นาที`, amount: v }); }
    const adds = mine.filter((a) => a.kind === 'add').reduce((t, a) => t + a.amount, 0);
    const wage = Math.max(0, base - cut + otPay + adds);
    const sso = cfg.sso && rate ? Math.min(SSO_CAP, Math.round(wage * SSO_RATE)) : 0;
    if (sso) deductions.push({ label: 'ประกันสังคม 5%', amount: sso });
    const gross = r2(earnings.reduce((t, e) => t + e.amount, 0));
    const totalDeduct = r2(deductions.reduce((t, e) => t + e.amount, 0));
    return {
      staff_id: s.id, name: s.name, role: s.role || '', period, pay_type: cfg.pay_type, rate, sso: !!cfg.sso, unset: !rate,
      stats: { present, late, lateMin, absent, leave, workHours: r2(workMin / 60), otHours, otAuto, otManual: ots.has(s.id) },
      earnings, deductions, gross, totalDeduct, net: r2(gross - totalDeduct),
      adj: mine.map((a) => ({ id: a.id, kind: a.kind, label: a.label, amount: a.amount })),
    };
  });
}

export async function handlePayroll(env: Env, route: string, c: Ctx): Promise<Response | null> {
  const db = env.DB!;
  const deny = () => json({ ok: false, error: 'forbidden' }, 403);
  const body = c.body || {};
  const period = clean(body.period, 7);

  if (route === 'admin/pay/mine') {
    if (!c.can('payslip')) return deny();
    if (!c.staffId) return json({ ok: true, periods: [], slip: null });
    const periods = ((await db.prepare('SELECT period FROM payroll_slips WHERE staff_id = ? ORDER BY period DESC LIMIT 36').bind(c.staffId).all()).results as any[]).map((r) => r.period);
    const pick = okPeriod(period) && periods.includes(period) ? period : periods[0];
    const row = pick ? await db.prepare('SELECT data FROM payroll_slips WHERE period = ? AND staff_id = ?').bind(pick, c.staffId).first<{ data: string }>() : null;
    return json({ ok: true, periods, period: pick || '', slip: row ? JSON.parse(row.data) : null });
  }

  if (!route.startsWith('admin/pay/')) return null;
  if (!c.can('payroll')) return deny();

  if (route === 'admin/pay/summary') {
    if (!okPeriod(period)) return json({ ok: false, error: 'invalid' }, 422);
    const run = await db.prepare('SELECT closed_at, closed_by FROM payroll_runs WHERE period = ?').bind(period).first<any>();
    let slips: any[];
    if (run) slips = ((await db.prepare('SELECT data FROM payroll_slips WHERE period = ? ORDER BY staff_id').bind(period).all()).results as any[]).map((r) => JSON.parse(r.data));
    else slips = await compute(env, period);
    return json({ ok: true, period, closed: !!run, closed_at: run?.closed_at || 0, closed_by: run?.closed_by || '', slips });
  }
  const isClosed = async () => !!(await db.prepare('SELECT 1 FROM payroll_runs WHERE period = ?').bind(period).first());
  const sid = Number(body.staff_id);

  if (route === 'admin/pay/config') {
    const type = ['month', 'day', 'hour'].includes(body.pay_type) ? body.pay_type : '';
    const rate = Number(body.rate);
    if (!sid || !type || !Number.isFinite(rate) || rate < 0 || rate > 10_000_000) return json({ ok: false, error: 'invalid' }, 422);
    await db.prepare('INSERT INTO staff_pay (staff_id, pay_type, rate, sso) VALUES (?,?,?,?) ON CONFLICT(staff_id) DO UPDATE SET pay_type = excluded.pay_type, rate = excluded.rate, sso = excluded.sso').bind(sid, type, rate, body.sso ? 1 : 0).run();
    return json({ ok: true });
  }
  if (route === 'admin/pay/adj' || route === 'admin/pay/adj/delete' || route === 'admin/pay/ot') {
    if (!okPeriod(period)) return json({ ok: false, error: 'invalid' }, 422);
    if (await isClosed()) return json({ ok: false, error: 'closed' }, 409);
    if (route === 'admin/pay/adj') {
      const kind = body.kind === 'deduct' ? 'deduct' : body.kind === 'add' ? 'add' : '';
      const label = clean(body.label, 60), amount = Number(body.amount);
      if (!sid || !kind || !label || !Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return json({ ok: false, error: 'invalid' }, 422);
      await db.prepare('INSERT INTO payroll_adj (staff_id, period, kind, label, amount) VALUES (?,?,?,?,?)').bind(sid, period, kind, label, amount).run();
    } else if (route === 'admin/pay/adj/delete') {
      await db.prepare('DELETE FROM payroll_adj WHERE id = ? AND period = ?').bind(Number(body.id), period).run();
    } else {
      if (!sid) return json({ ok: false, error: 'invalid' }, 422);
      if (body.hours === null || body.hours === '' || body.hours === undefined) await db.prepare('DELETE FROM payroll_ot WHERE period = ? AND staff_id = ?').bind(period, sid).run();
      else {
        const h = Number(body.hours);
        if (!Number.isFinite(h) || h < 0 || h > 400) return json({ ok: false, error: 'invalid' }, 422);
        await db.prepare('INSERT INTO payroll_ot (period, staff_id, hours) VALUES (?,?,?) ON CONFLICT(period, staff_id) DO UPDATE SET hours = excluded.hours').bind(period, sid, h).run();
      }
    }
    return json({ ok: true });
  }
  if (route === 'admin/pay/close') {
    if (!okPeriod(period)) return json({ ok: false, error: 'invalid' }, 422);
    if (await isClosed()) return json({ ok: false, error: 'closed' }, 409);
    const slips = await compute(env, period);
    const stmts = [db.prepare('INSERT INTO payroll_runs (period, closed_at, closed_by) VALUES (?,?,?)').bind(period, nowSec(), c.me.name), ...slips.map((s) => db.prepare('INSERT INTO payroll_slips (period, staff_id, data) VALUES (?,?,?)').bind(period, s.staff_id, JSON.stringify(s)))];
    for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
    return json({ ok: true });
  }
  if (route === 'admin/pay/reopen') {
    if (!okPeriod(period)) return json({ ok: false, error: 'invalid' }, 422);
    await db.batch([db.prepare('DELETE FROM payroll_slips WHERE period = ?').bind(period), db.prepare('DELETE FROM payroll_runs WHERE period = ?').bind(period)]);
    return json({ ok: true });
  }
  return null;
}
