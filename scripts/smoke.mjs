// Local smoke test for the portal API. Usage: node scripts/smoke.mjs http://127.0.0.1:8799/mada ADMIN_PASSWORD
const [base = 'http://127.0.0.1:8799/mada', pw = 'localtest-admin-1'] = process.argv.slice(2);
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
const check = (name, cond, extra = '') => console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (cond ? '' : '  ' + extra));

let r = await call('a', '/admin/login', { password: 'wrong' });
check('admin wrong password rejected', r.status === 401);
r = await call('a', '/admin/login', { password: pw });
check('admin login', r.d.ok);
r = await call('x', '/admin/data');
check('admin data needs session', r.status === 401);
r = await call('a', '/admin/resident', { name: 'คุณยายทดสอบ', branch: 'สาขาพาน เชียงราย', room: 'A1', program: 'ดูแลผู้สูงอายุ' });
check('create resident', r.d.ok, JSON.stringify(r.d));
const rid = r.d.id;
r = await call('a', '/admin/family', { resident_id: rid, name: 'ลูกสาว', phone: '081-234-5678' });
check('create family', r.d.ok && r.d.code?.length === 8, JSON.stringify(r.d));
const code = r.d.code;
r = await call('a', '/admin/family', { resident_id: rid, name: 'dup', phone: '0812345678' });
check('duplicate phone rejected', r.status === 409);
r = await call('a', '/admin/update', { resident_id: rid, kind: 'daily', body: 'วันนี้ทานอาหารได้ดี', vitals: 'ความดัน 120/80' });
check('post update', r.d.ok);
r = await call('f', '/portal/login', { phone: '0812345678', code: 'WRONG123' });
check('family wrong code rejected', r.status === 401);
r = await call('f', '/portal/login', { phone: '081-234-5678', code });
check('family login', r.d.ok, JSON.stringify(r.d));
r = await call('f', '/portal/me');
check('family sees own resident + update', r.d.ok && r.d.resident.name === 'คุณยายทดสอบ' && r.d.updates.length === 1, JSON.stringify(r.d));
r = await call('f', '/admin/data');
check('family cannot use admin', r.status === 401);
// second resident: family must not see it
const r2 = await call('a', '/admin/resident', { name: 'อีกคน', branch: 'สาขาสันทราย เชียงใหม่' });
await call('a', '/admin/update', { resident_id: r2.d.id, kind: 'notice', body: 'secret other' });
r = await call('f', '/portal/me');
check('family does not see other residents', !JSON.stringify(r.d).includes('secret other'));
await call('f', '/portal/logout', {});
r = await call('f', '/portal/me');
check('logged out family rejected', r.status === 401);
// cleanup
await call('a', '/admin/resident/delete', { id: rid });
await call('a', '/admin/resident/delete', { id: r2.d.id });
r = await call('a', '/admin/data');
check('cleanup', r.d.residents.length === 0 && r.d.families.length === 0);
