// Small DOM helpers shared by the stock, supplies and customer pages.
type El = HTMLElement;
const adm = () => (window as any).adm;

export function table(head: string[], rows: (string | Node)[][], rowClass?: (i: number) => string) {
  const wrap = adm().el('div', '', 'visit adm-card adm-tblwrap') as El;
  const t = adm().el('table', '', 'adm-tbl') as El;
  const hr = adm().el('tr') as El;
  for (const h of head) hr.append(adm().el('th', h));
  t.append(hr);
  if (!rows.length) { const tr = adm().el('tr') as El; const td = adm().el('td', 'ยังไม่มีข้อมูล') as HTMLTableCellElement; td.colSpan = head.length; tr.append(td); t.append(tr); }
  rows.forEach((r, i) => {
    const tr = adm().el('tr', '', rowClass?.(i) || '') as El;
    for (const c of r) { const td = adm().el('td') as El; td.append(c); tr.append(td); }
    t.append(tr);
  });
  wrap.append(t);
  return wrap;
}

export function button(label: string, onClick: () => void, cls = 'xdel') {
  const b = adm().el('button', label, cls) as HTMLButtonElement;
  b.type = 'button';
  b.onclick = onClick;
  return b;
}

export const group = (...nodes: Node[]) => { const s = adm().el('span') as El; nodes.forEach((n, i) => s.append(...(i ? [' ', n] : [n]))); return s; };

export function select(label: string, options: [string, string][], value: string, onChange: (v: string) => void) {
  const l = adm().el('label', label) as El;
  const s = document.createElement('select');
  for (const [v, t] of options) { const o = adm().el('option', t) as HTMLOptionElement; o.value = v; s.append(o); }
  s.value = value;
  s.onchange = () => onChange(s.value);
  l.append(s);
  return l;
}

export function input(label: string, type: string, value: string, onChange: (v: string) => void) {
  const l = adm().el('label', label) as El;
  const i = document.createElement('input');
  i.type = type;
  i.value = value;
  i.onchange = () => onChange(i.value);
  l.append(i);
  return l;
}

const ERR: Record<string, string> = { invalid: 'กรอกข้อมูลไม่ครบหรือไม่ถูกต้อง', not_enough: 'ของในสต็อกไม่พอ', forbidden: 'ไม่มีสิทธิ์ทำรายการนี้', line: 'ส่ง LINE ไม่สำเร็จ ตรวจผู้รับและโควตาข้อความ', day: 'วันที่ของรอบเช็กไม่ถูกต้อง' };

// POST then refresh; returns the error text for adm.edit ('' on success).
export async function send(path: string, body: unknown, done: () => void) {
  const r = await adm().call(path, body);
  if (!r.ok) return ERR[r.d.error] || 'บันทึกไม่สำเร็จ';
  done();
  return '';
}

export async function remove(question: string, path: string, body: unknown, done: () => void) {
  if (!confirm(question)) return;
  const err = await send(path, body, done);
  if (err) alert(err);
}

export const baht = (n: number) => n.toLocaleString('th-TH', { maximumFractionDigits: 2 });

export function csv(name: string, rows: (string | number)[][]) {
  // quote everything; a leading =+-@ would be run as a formula by spreadsheet apps
  const cell = (v: string | number) => `"${String(v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
