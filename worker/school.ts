// Uppathum care school (D1): staff side (admin/school/*) and the student's own read-only page (student/*).
// Student data is personal data (PDPA): every route checks who is asking, and money / scores
// are only returned to positions that hold the matching permission.
import { summarize } from '../src/data/school';
import { Env, json, clean, rateOk, randomHex, sha256, pbkdf2, timingSafeEqual, getCookie, setCookie } from './util';

const STUDENT_COOKIE = 'mada_s';
const MODES = ['onsite', 'online'];
const STATUSES = ['studying', 'graduated', 'paused', 'left'];
const MARKS = ['present', 'late', 'absent', 'leave'];
const METHODS = ['cash', 'transfer'];
const PAGE = 50;

const nowSec = () => Math.floor(Date.now() / 1000);
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const day = (v: unknown) => {
  const s = clean(v, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : '';
};
const num = (v: unknown, max = 1_000_000) => {
  const n = Number(v);
  return v !== '' && v !== null && v !== undefined && Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : null;
};
const id = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const tempPassword = () => {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
  return [...crypto.getRandomValues(new Uint8Array(8))].map((b) => alphabet[b % alphabet.length]).join('');
};

const ok = (extra: Record<string, unknown> = {}) => json({ ok: true, ...extra });
const bad = (error = 'invalid', status = 422) => json({ ok: false, error }, status);

type Row = Record<string, any>;
const rows = async (stmt: D1PreparedStatement) => (await stmt.all()).results as Row[];

const HOURS = "(SELECT COALESCE(SUM(c.hours), 0) FROM school_marks m JOIN school_classes c ON c.id = m.class_id WHERE m.enroll_id = e.id AND m.status IN ('present','late'))";
const PAID = '(SELECT COALESCE(SUM(p.amount), 0) FROM school_payments p WHERE p.enroll_id = e.id AND p.voided_at = 0)';
const ENROLL_SELECT = `SELECT e.id, e.student_id, e.cohort_id, e.mode, e.status, e.enrolled_on, e.fee, e.fee_reason,
  k.name AS cohort, k.course, o.title AS course_title, o.target_hours, o.pass_pct, ${HOURS} AS hours, ${PAID} AS paid
  FROM school_enrollments e JOIN school_cohorts k ON k.id = e.cohort_id JOIN school_courses o ON o.code = k.course`;

// Scores of one enrollment: the current cohort's items, plus anything scored in an earlier cohort.
async function scoreSheet(env: Env, enrollId: number, cohortId: number, passPct: number) {
  const items = await rows(
    env.DB!.prepare(
      `SELECT i.id, i.name, i.max_score, i.cohort_id, s.score FROM school_items i
       LEFT JOIN school_scores s ON s.item_id = i.id AND s.enroll_id = ?
       WHERE i.cohort_id = ? OR s.score IS NOT NULL ORDER BY i.id`,
    ).bind(enrollId, cohortId),
  );
  return { items, ...summarize(items, passPct) };
}

interface Ctx { can: (p: string) => boolean; body: any; me: { name: string } }

export async function handleSchool(env: Env, route: string, c: Ctx): Promise<Response | null> {
  const db = env.DB!;
  const body = c.body || {};
  const r = route.slice('admin/school/'.length);
  const forbidden = () => bad('forbidden', 403);
  if (!c.can('students')) return forbidden();
  const need = (p: string) => c.can(p);

  const cohortList = () =>
    rows(db.prepare('SELECT k.id, k.course, k.name, k.start_on, k.end_on, (SELECT COUNT(*) FROM school_enrollments e WHERE e.cohort_id = k.id) AS n FROM school_cohorts k ORDER BY k.id DESC'));
  const roster = (cohortId: number) =>
    rows(
      db.prepare(
        `SELECT e.id, e.status, e.fee, e.fee_reason, e.mode, s.id AS student_id, s.code, s.prefix, s.first_name, s.last_name, ${HOURS} AS hours, ${PAID} AS paid
         FROM school_enrollments e JOIN school_students s ON s.id = e.student_id WHERE e.cohort_id = ? ORDER BY s.code`,
      ).bind(cohortId),
    );
  // money is stripped for positions without the tuition permission
  const hideMoney = (list: Row[]) => (need('stufee') ? list : list.map(({ fee, fee_reason, paid, ...x }) => x));

  // ---------- registry ----------
  if (r === 'data') {
    const q = clean(body.q, 60);
    const cohort = id(body.cohort);
    const status = STATUSES.includes(body.status) ? body.status : '';
    const page = Math.max(0, Math.floor(Number(body.page) || 0));
    const where = `WHERE (? = '' OR instr(s.code, ?) > 0 OR instr(s.first_name || ' ' || s.last_name, ?) > 0)
      AND ((? = 0 AND ? = '') OR EXISTS (SELECT 1 FROM school_enrollments e WHERE e.student_id = s.id AND (? = 0 OR e.cohort_id = ?) AND (? = '' OR e.status = ?)))`;
    const args = [q, q, q, cohort, status, cohort, cohort, status, status];
    const total = (await db.prepare(`SELECT COUNT(*) AS n FROM school_students s ${where}`).bind(...args).first<{ n: number }>())!.n;
    const students = await rows(
      db.prepare(
        `SELECT s.id, s.code, s.prefix, s.first_name, s.last_name, s.phone,
          (SELECT group_concat(k.name, ', ') FROM school_enrollments e JOIN school_cohorts k ON k.id = e.cohort_id WHERE e.student_id = s.id) AS cohorts
         FROM school_students s ${where} ORDER BY s.id DESC LIMIT ${PAGE} OFFSET ?`,
      ).bind(...args, page * PAGE),
    );
    const courses = await rows(db.prepare('SELECT * FROM school_courses ORDER BY code'));
    return ok({ students, total, page, pageSize: PAGE, courses, cohorts: await cohortList() });
  }

  if (r === 'student/get') {
    const student = await db
      .prepare("SELECT id, code, prefix, first_name, last_name, birthdate, phone, address, guardian_name, guardian_rel, guardian_phone, consent_at, hash != '' AS has_login FROM school_students WHERE id = ?")
      .bind(id(body.id))
      .first<Row>();
    if (!student) return bad('not_found', 404);
    let enrollments = await rows(db.prepare(`${ENROLL_SELECT} WHERE e.student_id = ? ORDER BY e.id DESC`).bind(student.id));
    const payments = need('stufee')
      ? await rows(db.prepare('SELECT p.* FROM school_payments p JOIN school_enrollments e ON e.id = p.enroll_id WHERE e.student_id = ? ORDER BY p.paid_on, p.id').bind(student.id))
      : [];
    if (need('stugrade'))
      enrollments = await Promise.all(enrollments.map(async (e) => ({ ...e, grades: await scoreSheet(env, e.id, e.cohort_id, e.pass_pct) })));
    return ok({ student, enrollments: hideMoney(enrollments), payments });
  }

  const newEnrollment = async (studentId: number | null) => {
    const k = await db
      .prepare('SELECT k.id, o.price_onsite, o.price_online FROM school_cohorts k JOIN school_courses o ON o.code = k.course WHERE k.id = ?')
      .bind(id(body.cohort_id))
      .first<Row>();
    if (!k || !MODES.includes(body.mode)) return null;
    // studentId null = the student inserted earlier in the same batch
    return db
      .prepare(`INSERT INTO school_enrollments (student_id, cohort_id, mode, enrolled_on, fee) VALUES (${studentId ? '?' : '(SELECT MAX(id) FROM school_students)'},?,?,?,?)`)
      .bind(...(studentId ? [studentId] : []), k.id, body.mode, day(body.enrolled_on) || today(), body.mode === 'online' ? k.price_online : k.price_onsite);
  };

  if (r === 'student/save') {
    if (!need('stuedit')) return forbidden();
    const f = [
      clean(body.prefix, 20), clean(body.first_name, 60), clean(body.last_name, 60), day(body.birthdate), clean(body.phone, 30),
      clean(body.address, 300), clean(body.guardian_name, 120), clean(body.guardian_rel, 40), clean(body.guardian_phone, 30),
    ];
    if (!f[1] || !f[2]) return bad();
    if (body.id) {
      const u = await db
        .prepare('UPDATE school_students SET prefix=?, first_name=?, last_name=?, birthdate=?, phone=?, address=?, guardian_name=?, guardian_rel=?, guardian_phone=? WHERE id=?')
        .bind(...f, id(body.id))
        .run();
      return u.meta.changes ? ok({ id: id(body.id) }) : bad('not_found', 404);
    }
    const enroll = await newEnrollment(null);
    if (!enroll) return bad();
    // student code = 2-digit Buddhist year + running id, e.g. 690001
    const yy = String((Number(today().slice(0, 4)) + 543) % 100).padStart(2, '0');
    const res = await db.batch([
      db.prepare('INSERT INTO school_students (prefix, first_name, last_name, birthdate, phone, address, guardian_name, guardian_rel, guardian_phone, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(...f, nowSec()),
      db.prepare("UPDATE school_students SET code = ? || printf('%04d', id) WHERE id = last_insert_rowid()").bind(yy),
      enroll,
    ]);
    return ok({ id: res[0].meta.last_row_id });
  }

  if (r === 'enroll/add') {
    if (!need('stuedit')) return forbidden();
    const student = id(body.student_id);
    if (!(await db.prepare('SELECT id FROM school_students WHERE id = ?').bind(student).first())) return bad('not_found', 404);
    if (await db.prepare('SELECT id FROM school_enrollments WHERE student_id = ? AND cohort_id = ?').bind(student, id(body.cohort_id)).first()) return bad('exists', 409);
    const enroll = await newEnrollment(student);
    if (!enroll) return bad();
    await enroll.run();
    return ok();
  }

  if (r === 'enroll/update') {
    if (!need('stuedit')) return forbidden();
    const e = await db.prepare('SELECT e.*, k.course FROM school_enrollments e JOIN school_cohorts k ON k.id = e.cohort_id WHERE e.id = ?').bind(id(body.id)).first<Row>();
    if (!e) return bad('not_found', 404);
    if (!STATUSES.includes(body.status) || !MODES.includes(body.mode)) return bad();
    const cohort = id(body.cohort_id) || e.cohort_id;
    if (cohort !== e.cohort_id) {
      if (!need('stuadmin')) return forbidden();
      const k = await db.prepare('SELECT course FROM school_cohorts WHERE id = ?').bind(cohort).first<Row>();
      if (!k || k.course !== e.course) return bad('course_mismatch');
      if (await db.prepare('SELECT id FROM school_enrollments WHERE student_id = ? AND cohort_id = ?').bind(e.student_id, cohort).first()) return bad('exists', 409);
    }
    await db.prepare('UPDATE school_enrollments SET status = ?, mode = ?, cohort_id = ? WHERE id = ?').bind(body.status, body.mode, cohort, e.id).run();
    return ok();
  }

  if (r === 'student/delete') {
    if (!need('stuadmin')) return forbidden();
    const s = id(body.id);
    const mine = 'enroll_id IN (SELECT id FROM school_enrollments WHERE student_id = ?)';
    const res = await db.batch([
      db.prepare(`DELETE FROM school_marks WHERE ${mine}`).bind(s),
      db.prepare(`DELETE FROM school_scores WHERE ${mine}`).bind(s),
      db.prepare(`DELETE FROM school_payments WHERE ${mine}`).bind(s),
      db.prepare('DELETE FROM school_sessions WHERE student_id = ?').bind(s),
      db.prepare('DELETE FROM school_enrollments WHERE student_id = ?').bind(s),
      db.prepare('DELETE FROM school_students WHERE id = ?').bind(s),
    ]);
    return res[5].meta.changes ? ok() : bad('not_found', 404);
  }

  if (r === 'student/reset') {
    if (!need('stuadmin')) return forbidden();
    const code = tempPassword();
    const salt = randomHex(16);
    const s = await db
      .prepare('UPDATE school_students SET salt = ?, hash = ?, must_change = 1, failed = 0, locked_until = 0 WHERE id = ? RETURNING code')
      .bind(salt, await pbkdf2(code, salt), id(body.id))
      .first<Row>();
    if (!s) return bad('not_found', 404);
    await db.prepare('DELETE FROM school_sessions WHERE student_id = ?').bind(id(body.id)).run();
    return ok({ code: s.code, password: code });
  }

  // ---------- cohorts and course settings ----------
  if (r === 'cohort/save') {
    if (!need('stuadmin')) return forbidden();
    const name = clean(body.name, 60);
    if (!name) return bad();
    try {
      if (body.id) {
        await db.prepare('UPDATE school_cohorts SET name = ?, start_on = ?, end_on = ? WHERE id = ?').bind(name, day(body.start_on), day(body.end_on), id(body.id)).run();
      } else {
        if (!(await db.prepare('SELECT code FROM school_courses WHERE code = ?').bind(clean(body.course, 10)).first())) return bad();
        await db.prepare('INSERT INTO school_cohorts (course, name, start_on, end_on) VALUES (?,?,?,?)').bind(clean(body.course, 10), name, day(body.start_on), day(body.end_on)).run();
      }
    } catch {
      return bad('name_taken', 409);
    }
    return ok();
  }
  if (r === 'cohort/delete') {
    if (!need('stuadmin')) return forbidden();
    const k = id(body.id);
    const used = await db
      .prepare('SELECT (SELECT COUNT(*) FROM school_enrollments WHERE cohort_id = ?1) + (SELECT COUNT(*) FROM school_classes WHERE cohort_id = ?1) + (SELECT COUNT(*) FROM school_items WHERE cohort_id = ?1) AS n')
      .bind(k)
      .first<{ n: number }>();
    if (used!.n) return bad('in_use', 409);
    await db.prepare('DELETE FROM school_cohorts WHERE id = ?').bind(k).run();
    return ok();
  }
  if (r === 'course/save') {
    if (!need('stuadmin')) return forbidden();
    const v = [num(body.price_onsite), num(body.price_online), num(body.target_hours, 100_000), num(body.pass_pct, 100)];
    if (v.some((x) => x === null)) return bad();
    await db.prepare('UPDATE school_courses SET price_onsite = ?, price_online = ?, target_hours = ?, pass_pct = ? WHERE code = ?').bind(...v, clean(body.code, 10)).run();
    return ok();
  }

  // ---------- class attendance ----------
  if (r.startsWith('class/')) {
    if (!need('stuclass')) return forbidden();
    if (r === 'class/list') {
      const k = id(body.cohort_id);
      const classes = await rows(db.prepare('SELECT id, day, topic, hours, by_name FROM school_classes WHERE cohort_id = ? ORDER BY day DESC, id DESC').bind(k));
      const marks = await rows(db.prepare('SELECT m.class_id, m.enroll_id, m.status FROM school_marks m JOIN school_classes c ON c.id = m.class_id WHERE c.cohort_id = ?').bind(k));
      return ok({ classes, marks, roster: hideMoney(await roster(k)) });
    }
    if (r === 'class/save') {
      const d = day(body.day);
      const topic = clean(body.topic, 200);
      const hours = num(body.hours, 24);
      if (!d || !topic || !hours) return bad();
      if (body.id) await db.prepare('UPDATE school_classes SET day = ?, topic = ?, hours = ? WHERE id = ?').bind(d, topic, hours, id(body.id)).run();
      else {
        if (!(await db.prepare('SELECT id FROM school_cohorts WHERE id = ?').bind(id(body.cohort_id)).first())) return bad();
        await db.prepare('INSERT INTO school_classes (cohort_id, day, topic, hours, by_name) VALUES (?,?,?,?,?)').bind(id(body.cohort_id), d, topic, hours, c.me.name).run();
      }
      return ok();
    }
    if (r === 'class/delete') {
      await db.batch([
        db.prepare('DELETE FROM school_marks WHERE class_id = ?').bind(id(body.id)),
        db.prepare('DELETE FROM school_classes WHERE id = ?').bind(id(body.id)),
      ]);
      return ok();
    }
    if (r === 'class/mark') {
      const cls = await db.prepare('SELECT id, cohort_id FROM school_classes WHERE id = ?').bind(id(body.class_id)).first<Row>();
      if (!cls) return bad('not_found', 404);
      const members = new Set((await rows(db.prepare('SELECT id FROM school_enrollments WHERE cohort_id = ?').bind(cls.cohort_id))).map((x) => x.id));
      const list = Object.entries(body.marks || {}).map(([e, s]) => [Number(e), String(s)] as const);
      if (!list.length || list.some(([e, s]) => !members.has(e) || !MARKS.includes(s))) return bad();
      await db.batch(
        list.map(([e, s]) =>
          db
            .prepare('INSERT INTO school_marks (enroll_id, class_id, status, by_name) VALUES (?,?,?,?) ON CONFLICT (enroll_id, class_id) DO UPDATE SET status = excluded.status, by_name = excluded.by_name')
            .bind(e, cls.id, s, c.me.name),
        ),
      );
      return ok();
    }
    return null;
  }

  // ---------- tuition ----------
  if (r.startsWith('fee/')) {
    if (!need('stufee')) return forbidden();
    if (r === 'fee/list') return ok({ roster: await roster(id(body.cohort_id)) });
    if (r === 'fee/pay') {
      const amount = num(body.amount);
      const paidOn = day(body.paid_on);
      if (!amount || !paidOn || !METHODS.includes(body.method)) return bad();
      // one statement, so two cashiers cannot both collect the same balance
      const ins = await db
        .prepare(
          `INSERT INTO school_payments (enroll_id, paid_on, amount, method, note, by_name, at)
           SELECT e.id, ?, ?, ?, ?, ?, ? FROM school_enrollments e WHERE e.id = ? AND ROUND(e.fee - ${PAID}, 2) >= ?`,
        )
        .bind(paidOn, amount, body.method, clean(body.note, 200), c.me.name, nowSec(), id(body.enroll_id), amount)
        .run();
      return ins.meta.changes ? ok() : bad('over_balance', 409);
    }
    if (r === 'fee/void') {
      if (!need('stuadmin')) return forbidden();
      const u = await db.prepare('UPDATE school_payments SET voided_at = ?, voided_by = ? WHERE id = ? AND voided_at = 0').bind(nowSec(), c.me.name, id(body.id)).run();
      return u.meta.changes ? ok() : bad('not_found', 404);
    }
    if (r === 'fee/set') {
      if (!need('stuadmin')) return forbidden();
      const fee = num(body.fee);
      const reason = clean(body.reason, 200);
      if (fee === null || !reason) return bad();
      const u = await db
        .prepare('UPDATE school_enrollments SET fee = ?, fee_reason = ? WHERE id = ?')
        .bind(fee, `${reason} (โดย ${c.me.name} ${today()})`, id(body.enroll_id))
        .run();
      return u.meta.changes ? ok() : bad('not_found', 404);
    }
    return null;
  }

  // ---------- scores ----------
  if (r.startsWith('grade/')) {
    if (!need('stugrade')) return forbidden();
    if (r === 'grade/list') {
      const k = id(body.cohort_id);
      const items = await rows(db.prepare('SELECT id, name, max_score FROM school_items WHERE cohort_id = ? ORDER BY id').bind(k));
      const scores = await rows(db.prepare('SELECT s.item_id, s.enroll_id, s.score FROM school_scores s JOIN school_items i ON i.id = s.item_id WHERE i.cohort_id = ?').bind(k));
      const course = await db.prepare('SELECT o.pass_pct FROM school_cohorts x JOIN school_courses o ON o.code = x.course WHERE x.id = ?').bind(k).first<Row>();
      return ok({ items, scores, roster: hideMoney(await roster(k)), pass_pct: course?.pass_pct ?? 60 });
    }
    if (r === 'grade/item/save') {
      const name = clean(body.name, 100);
      const max = num(body.max_score, 1000);
      if (!name || !max) return bad();
      if (body.id) {
        const over = await db.prepare('SELECT COUNT(*) AS n FROM school_scores WHERE item_id = ? AND score > ?').bind(id(body.id), max).first<{ n: number }>();
        if (over!.n) return bad('score_over_max', 409);
        await db.prepare('UPDATE school_items SET name = ?, max_score = ? WHERE id = ?').bind(name, max, id(body.id)).run();
      } else {
        if (!(await db.prepare('SELECT id FROM school_cohorts WHERE id = ?').bind(id(body.cohort_id)).first())) return bad();
        await db.prepare('INSERT INTO school_items (cohort_id, name, max_score) VALUES (?,?,?)').bind(id(body.cohort_id), name, max).run();
      }
      return ok();
    }
    if (r === 'grade/item/delete') {
      await db.batch([
        db.prepare('DELETE FROM school_scores WHERE item_id = ?').bind(id(body.id)),
        db.prepare('DELETE FROM school_items WHERE id = ?').bind(id(body.id)),
      ]);
      return ok();
    }
    if (r === 'grade/score') {
      const item = await db.prepare('SELECT id, cohort_id, max_score FROM school_items WHERE id = ?').bind(id(body.item_id)).first<Row>();
      if (!item) return bad('not_found', 404);
      const members = new Set((await rows(db.prepare('SELECT id FROM school_enrollments WHERE cohort_id = ?').bind(item.cohort_id))).map((x) => x.id));
      const stmts: D1PreparedStatement[] = [];
      for (const [e, v] of Object.entries(body.scores || {})) {
        if (!members.has(Number(e))) return bad();
        if (v === '' || v === null) {
          stmts.push(db.prepare('DELETE FROM school_scores WHERE enroll_id = ? AND item_id = ?').bind(Number(e), item.id));
          continue;
        }
        const score = num(v, item.max_score);
        if (score === null) return bad('score_over_max', 422);
        stmts.push(
          db
            .prepare('INSERT INTO school_scores (enroll_id, item_id, score, by_name) VALUES (?,?,?,?) ON CONFLICT (enroll_id, item_id) DO UPDATE SET score = excluded.score, by_name = excluded.by_name')
            .bind(Number(e), item.id, score, c.me.name),
        );
      }
      if (!stmts.length) return bad();
      await db.batch(stmts);
      return ok();
    }
    return null;
  }

  return null;
}

// ---------- the student's own page: read only, own records only ----------
export async function handleStudent(req: Request, env: Env, cookiePath: string, route: string, body: any): Promise<Response> {
  const db = env.DB!;
  const isPost = req.method === 'POST';

  if (route === 'student/login' && isPost) {
    const code = clean(body.code, 12).replace(/\s/g, '');
    // keyed per account too: a whole classroom shares one IP address
    if (!(await rateOk(env.RL_LOGIN, req, ':s:' + code))) return bad('rate', 429);
    const password = clean(body.password, 200);
    const s = await db.prepare("SELECT id, salt, hash, must_change, failed, locked_until FROM school_students WHERE code = ? AND hash != ''").bind(code).first<Row>();
    if (s && s.locked_until > nowSec()) return bad('locked', 429);
    // hash even for unknown codes so timing does not reveal which codes exist
    const calc = await pbkdf2(s?.must_change ? password.toUpperCase() : password, s?.salt || '00'.repeat(16));
    if (!s || !timingSafeEqual(calc, s.hash)) {
      if (s) {
        const failed = s.failed + 1;
        await db.prepare('UPDATE school_students SET failed = ?, locked_until = ? WHERE id = ?').bind(failed >= 5 ? 0 : failed, failed >= 5 ? nowSec() + 900 : 0, s.id).run();
      }
      return bad('invalid', 401);
    }
    const token = randomHex(32);
    await db.batch([
      db.prepare('UPDATE school_students SET failed = 0, locked_until = 0 WHERE id = ?').bind(s.id),
      db.prepare('DELETE FROM school_sessions WHERE expires < ?').bind(nowSec()),
      db.prepare('INSERT INTO school_sessions (token_hash, student_id, expires) VALUES (?,?,?)').bind(await sha256(token), s.id, nowSec() + 8 * 3600),
    ]);
    return json({ ok: true }, 200, { 'set-cookie': setCookie(STUDENT_COOKIE, token, 8 * 3600, cookiePath) });
  }

  const token = getCookie(req, STUDENT_COOKIE);
  const s = token
    ? await db
        .prepare('SELECT s.id, s.code, s.prefix, s.first_name, s.last_name, s.birthdate, s.phone, s.address, s.guardian_name, s.guardian_rel, s.guardian_phone, s.must_change FROM school_sessions t JOIN school_students s ON s.id = t.student_id WHERE t.token_hash = ? AND t.expires > ?')
        .bind(await sha256(token), nowSec())
        .first<Row>()
    : null;
  if (!s) return bad('auth', 401);

  if (route === 'student/logout' && isPost) {
    await db.prepare('DELETE FROM school_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': setCookie(STUDENT_COOKIE, '', 0, cookiePath) });
  }

  if (route === 'student/password' && isPost) {
    const password = clean(body.password, 200);
    if (!s.must_change) return bad('forbidden', 403);
    if (password.length < 8 || !body.consent) return bad();
    const salt = randomHex(16);
    await db.prepare('UPDATE school_students SET salt = ?, hash = ?, must_change = 0, consent_at = ? WHERE id = ?').bind(salt, await pbkdf2(password, salt), nowSec(), s.id).run();
    return ok();
  }

  if (route === 'student/me') {
    // nothing is shown until the temporary password is replaced and the notice accepted
    if (s.must_change) return ok({ mustChange: true, name: `${s.prefix}${s.first_name} ${s.last_name}` });
    const { id: studentId, must_change, ...student } = s;
    const enrollments = await rows(db.prepare(`${ENROLL_SELECT} WHERE e.student_id = ? ORDER BY e.id DESC`).bind(studentId));
    const out = await Promise.all(
      enrollments.map(async ({ fee_reason, student_id, ...e }) => ({
        ...e,
        grades: await scoreSheet(env, e.id, e.cohort_id, e.pass_pct),
        payments: await rows(db.prepare('SELECT paid_on, amount, method FROM school_payments WHERE enroll_id = ? AND voided_at = 0 ORDER BY paid_on, id').bind(e.id)),
        classes: await rows(db.prepare('SELECT c.day, c.topic, c.hours, m.status FROM school_marks m JOIN school_classes c ON c.id = m.class_id WHERE m.enroll_id = ? ORDER BY c.day DESC').bind(e.id)),
      })),
    );
    return ok({ student, enrollments: out });
  }

  return bad('not_found', 404);
}
