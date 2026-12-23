// Local test of the school module. Run against `wrangler dev` with a local D1 (made-up data only):
//   node scripts/school-smoke.mjs http://127.0.0.1:8797/mada ADMIN_PASSWORD
import assert from 'node:assert/strict';
import { summarize } from '../src/data/school.ts';

const [base = 'http://127.0.0.1:8797/mada', pw = 'localtest-admin-1'] = process.argv.slice(2);
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(base)) throw new Error('local servers only');
const origin = new URL(base).origin;
const jar = {};
const call = async (who, path, body) => {
  const res = await fetch(base + '/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', origin, cookie: jar[who] || '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = res.headers.get('set-cookie');
  if (sc) jar[who] = sc.split(';')[0];
  return { status: res.status, d: await res.json().catch(() => ({})) };
};
let failed = 0;
const check = (name, cond, extra) => {
  if (!cond) failed++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (cond || extra === undefined ? '' : '  ' + JSON.stringify(extra)));
};
const school = (who, path, body = {}) => call(who, '/admin/school/' + path, body);

assert.deepEqual(summarize([{ max_score: 50, score: 30 }, { max_score: 50, score: 30 }], 60), { pct: 60, complete: true, passed: true });
assert.deepEqual(summarize([{ max_score: 50, score: 10 }, { max_score: 50, score: null }], 60), { pct: 20, complete: false, passed: null });
assert.deepEqual(summarize([], 60), { pct: null, complete: false, passed: null });
console.log('PASS  score summary');

const run = Date.now().toString(36);
let r = await school('nobody', 'data');
check('no session: rejected', r.status === 401);
r = await call('a', '/admin/login', { password: pw });
check('admin login', r.d.ok, r.d);

// staff positions: teacher (class + score) and finance (tuition)
const staff = async (who, perms) => {
  const role = await call('a', '/admin/role', { name: `${who}-${run}`, perms });
  const made = await call('a', '/admin/staff/create', { username: `${who}${run}`, name: `ทดสอบ ${who}`, role_id: role.d.id });
  const login = await call(who, '/admin/login', { username: `${who}${run}`, password: made.d.code });
  check(`${who} login`, login.d.ok, login.d);
};
await staff('teacher', ['students', 'stuclass', 'stugrade']);
await staff('finance', ['students', 'stufee']);
await staff('nurse', ['updates']);
r = await school('nurse', 'data');
check('position without school permission: forbidden', r.status === 403);

await school('a', 'cohort/save', { course: 'CG', name: `CG-${run}` });
await school('a', 'cohort/save', { course: 'NA', name: `NA-${run}` });
r = await school('a', 'data');
const cg = r.d.cohorts.find((k) => k.name === `CG-${run}`).id;
const na = r.d.cohorts.find((k) => k.name === `NA-${run}`).id;

r = await school('a', 'student/save', { prefix: 'น.ส.', first_name: 'สมมติ', last_name: run, cohort_id: cg, mode: 'onsite' });
check('create student', r.d.ok && r.d.id > 0, r.d);
const s1 = r.d.id;
r = await school('a', 'student/save', { first_name: 'อีกคน', last_name: run, cohort_id: cg, mode: 'online' });
const s2 = r.d.id;
r = await school('a', 'student/get', { id: s1 });
const e1 = r.d.enrollments[0];
const code1 = r.d.student.code;
check('code assigned, fee from course price', /^\d{6}$/.test(code1) && e1.fee === 25000, { code1, fee: e1.fee });
check('no password hash leaves the server', !JSON.stringify(r.d).includes('hash') && !JSON.stringify(r.d).includes('salt'));
const e2 = (await school('a', 'student/get', { id: s2 })).d.enrollments[0];
check('online price', e2.fee === 20000);
r = await school('a', 'data', { q: code1 });
check('search by code', r.d.total === 1 && r.d.students[0].id === s1, r.d.total);

r = await school('teacher', 'student/save', { id: s1, first_name: 'x', last_name: 'y' });
check('teacher cannot edit registry', r.status === 403);
r = await school('teacher', 'student/get', { id: s1 });
check('teacher sees no money', r.d.ok && r.d.enrollments[0].fee === undefined && r.d.enrollments[0].paid === undefined && r.d.payments.length === 0, r.d);
r = await school('teacher', 'fee/list', { cohort_id: cg });
check('teacher cannot open tuition', r.status === 403);
r = await school('finance', 'grade/list', { cohort_id: cg });
check('finance cannot open scores', r.status === 403);
r = await school('finance', 'student/get', { id: s1 });
check('finance sees no scores', r.d.ok && r.d.enrollments[0].grades === undefined);
for (const [path, body] of [['student/reset', { id: s1 }], ['student/delete', { id: s1 }], ['cohort/save', { course: 'CG', name: 'no' }], ['course/save', { code: 'CG' }]]) {
  for (const who of ['teacher', 'finance']) {
    r = await school(who, path, body);
    check(`${who} cannot ${path}`, r.status === 403, r.status);
  }
}

// hours: only present and late count
const addClass = async (hours, topic) => {
  await school('teacher', 'class/save', { cohort_id: cg, day: '2026-01-05', topic, hours });
  return (await school('teacher', 'class/list', { cohort_id: cg })).d.classes.find((c) => c.topic === topic).id;
};
const c1 = await addClass(3, 'a'), c2 = await addClass(2, 'b'), c3 = await addClass(4, 'c');
await school('teacher', 'class/mark', { class_id: c1, marks: { [e1.id]: 'present', [e2.id]: 'absent' } });
await school('teacher', 'class/mark', { class_id: c2, marks: { [e1.id]: 'late' } });
await school('teacher', 'class/mark', { class_id: c3, marks: { [e1.id]: 'leave' } });
r = await school('teacher', 'class/list', { cohort_id: cg });
check('hours = present + late', r.d.roster.find((x) => x.id === e1.id).hours === 5 && r.d.roster.find((x) => x.id === e2.id).hours === 0, r.d.roster);
check('class roster hides money from teacher', r.d.roster.every((x) => x.fee === undefined && x.paid === undefined));
r = await school('teacher', 'class/mark', { class_id: c1, marks: { 999999: 'present' } });
check('cannot mark someone outside the cohort', r.status === 422);

// tuition
const pay = (who, amount) => school(who, 'fee/pay', { enroll_id: e1.id, amount, paid_on: '2026-01-10', method: 'cash' });
r = await pay('finance', 10000);
check('finance records payment', r.d.ok, r.d);
r = await pay('finance', 20000);
check('cannot collect more than the balance', r.status === 409, r.d);
r = await school('finance', 'fee/set', { enroll_id: e1.id, fee: 1, reason: 'x' });
check('finance cannot change fee', r.status === 403);
const payId = (await school('finance', 'student/get', { id: s1 })).d.payments[0].id;
r = await school('finance', 'fee/void', { id: payId });
check('finance cannot void', r.status === 403);
r = await school('a', 'fee/set', { enroll_id: e1.id, fee: 24000 });
check('fee change needs a reason', r.status === 422);
await school('a', 'fee/set', { enroll_id: e1.id, fee: 24000, reason: 'ส่วนลด' });
await pay('finance', 500);
await school('a', 'fee/void', { id: payId });
r = await school('finance', 'fee/list', { cohort_id: cg });
const row = r.d.roster.find((x) => x.id === e1.id);
check('balance ignores voided payment', row.fee === 24000 && row.paid === 500, row);

// scores
await school('teacher', 'grade/item/save', { cohort_id: cg, name: 'สอบ', max_score: 50 });
const item = (await school('teacher', 'grade/list', { cohort_id: cg })).d.items[0].id;
r = await school('teacher', 'grade/score', { item_id: item, scores: { [e1.id]: 51 } });
check('score above max rejected', r.status === 422);
await school('teacher', 'grade/score', { item_id: item, scores: { [e1.id]: 40, [e2.id]: 10 } });
r = await school('a', 'student/get', { id: s1 });
check('score percent and pass', r.d.enrollments[0].grades.pct === 80 && r.d.enrollments[0].grades.passed === true, r.d.enrollments[0].grades);

// second course for the same person, and moving cohort rules
await school('a', 'enroll/add', { student_id: s1, cohort_id: na, mode: 'onsite' });
r = await school('a', 'student/get', { id: s1 });
check('one person, two enrollments', r.d.enrollments.length === 2);
r = await school('a', 'enroll/update', { id: e1.id, status: 'studying', mode: 'onsite', cohort_id: na });
check('cannot move across courses', r.status === 422);
r = await school('a', 'cohort/delete', { id: cg });
check('cohort in use cannot be deleted', r.status === 409);

// student side
r = await call('a', '/admin/school/student/reset', { id: s1 });
const temp = r.d.password;
check('temp password issued', temp?.length === 8, r.d);
r = await call('s', '/student/me');
check('student page needs login', r.status === 401);
r = await call('s', '/student/login', { code: code1, password: 'WRONG999' });
check('wrong password rejected', r.status === 401);
r = await call('s', '/student/login', { code: code1, password: temp.toLowerCase() });
check('student login with temp password', r.d.ok, r.d);
r = await call('s', '/student/me');
check('nothing shown before new password + consent', r.d.mustChange === true && r.d.enrollments === undefined && r.d.student === undefined, r.d);
r = await call('s', '/student/password', { password: 'newpassword1' });
check('consent required', r.status === 422);
r = await call('s', '/student/password', { password: 'newpassword1', consent: true });
check('set password', r.d.ok, r.d);
r = await call('s', '/student/me');
const own = r.d.enrollments?.find((e) => e.id === e1.id);
check('student sees own hours, fee, scores', own?.hours === 5 && own.paid === 500 && own.grades.pct === 80 && own.payments.length === 1, r.d);
check('student never sees another student', !JSON.stringify(r.d).includes('อีกคน') && r.d.enrollments.every((e) => e.id !== e2.id));
check('student response has no staff-only fields', !/salt|hash|by_name|fee_reason|voided/.test(JSON.stringify(r.d)));
r = await call('s', '/admin/school/data', {});
check('student cookie is not a staff session', r.status === 401);
r = await call('s', '/student/password', { password: 'another123', consent: true });
check('password change only on first login', r.status === 403);
await call('s', '/student/logout', {});
r = await call('s', '/student/me');
check('logged out student rejected', r.status === 401);

// delete removes everything (and cleans up after this test)
for (const id of [s1, s2]) await school('a', 'student/delete', { id });
r = await school('a', 'student/get', { id: s1 });
check('deleted student is gone', r.status === 404);
for (const c of [c1, c2, c3]) await school('a', 'class/delete', { id: c });
await school('a', 'grade/item/delete', { id: item });
check('empty cohorts can be deleted', (await school('a', 'cohort/delete', { id: cg })).d.ok && (await school('a', 'cohort/delete', { id: na })).d.ok);
const me = (await call('a', '/admin/staff', undefined)).d.staff || [];
for (const u of me.filter((u) => u.username.endsWith(run))) await call('a', '/admin/staff/delete', { id: u.id });
const roles = (await call('a', '/admin/roles')).d.roles || [];
for (const x of roles.filter((x) => x.name.endsWith(run))) await call('a', '/admin/role/delete', { id: x.id });

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
