// Month roster grid shared by the staff schedule page and the admin roster editor.
export interface Cell { day: string; dow: number; leave: string; work: boolean; type: number; start: string; end: string; custom: boolean }
export interface Row { id: number; name: string; me: boolean; default: { start: string; end: string }; days: Cell[] }
export interface Type { id: number; name: string; short: string; shift_start: string; shift_end: string; color: string }
export interface RosterData { month: string; today: string; canEdit: boolean; types: Type[]; staff: Row[] }

const DN = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const el = (tag: string, text?: string, cls?: string) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };

const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
export const monthTitle = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${y + 543}`; };

export function cellInfo(c: Cell, types: Type[]) {
  if (c.leave) return { text: 'ล', color: '#8a5a00', bg: '#fff1cc', title: c.leave };
  if (!c.work) return { text: '–', color: '#9a8fb5', bg: '', title: 'วันหยุด' };
  const t = types.find((x) => x.id === c.type);
  if (t) return { text: t.short, color: '#fff', bg: t.color, title: `${t.name} ${t.shift_start}–${t.shift_end}` };
  return { text: '•', color: '#5b21b6', bg: '#ece4ff', title: `ปกติ ${c.start}–${c.end}` };
}

export interface GridOpts { selected?: Set<string>; onRow?: (row: Row) => void; onCol?: (day: string) => void; fit?: boolean }
// Board view: one row per day, one column per shift, names of who works that shift in the cell.
export function drawBoard(host: HTMLElement, d: RosterData, onPick?: (row: Row, c: Cell) => void) {
  host.textContent = '';
  const wrap = el('div', '', 'rg-wrap bd-wrap'); const t = el('table', '', 'bd');
  type Col = { key: string; label: string; sub: string; color: string };
  const cols: Col[] = [...d.types.map((ty) => ({ key: 't' + ty.id, label: ty.name, sub: ty.shift_start + '–' + ty.shift_end, color: ty.color })), { key: 'def', label: 'เวลาปกติ', sub: 'ตามที่ตั้งไว้', color: '#7c6aa8' }, { key: 'lv', label: 'ลา', sub: '', color: '#b8860b' }];
  const hr = el('tr'); hr.append(el('th', 'วัน', 'bd-day'));
  for (const c of cols) { const th = el('th'); th.style.borderBottom = '4px solid ' + c.color; th.append(el('b', c.label), el('small', c.sub)); hr.append(th); }
  t.append(hr);
  const n = d.staff[0]?.days.length || 0;
  for (let i = 0; i < n; i++) {
    const c0 = d.staff[0].days[i];
    const tr = el('tr', '', (c0.dow === 0 || c0.dow === 6 ? 'we ' : '') + (c0.day === d.today ? 'today' : ''));
    const dn = el('td', '', 'bd-day'); dn.append(el('b', String(Number(c0.day.slice(8)))), el('small', DN[c0.dow])); tr.append(dn);
    const buckets = new Map<string, { r: Row; c: Cell }[]>();
    for (const r of d.staff) {
      const c = r.days[i];
      const k = c.leave ? 'lv' : c.work ? (c.type ? 't' + c.type : 'def') : '';
      if (k) (buckets.get(k) || buckets.set(k, []).get(k)!).push({ r, c });
    }
    for (const col of cols) {
      const td = el('td');
      for (const { r, c } of buckets.get(col.key) || []) {
        const ch = el('span', r.name.split(' ')[0], 'bd-n' + (r.me ? ' me' : '')); ch.style.background = col.key === 'lv' ? '#fff1cc' : col.key === 'def' ? '#ece4ff' : col.color;
        ch.style.color = col.key === 'lv' ? '#8a5a00' : col.key === 'def' ? '#5b21b6' : '#fff'; ch.title = r.name;
        if (col.key === 'def' && c.start) ch.append(el('small', c.start + '–' + c.end));
        if (onPick) { ch.tabIndex = 0; ch.setAttribute('role', 'button'); ch.onclick = () => onPick(r, c); }
        td.append(ch);
      }
      tr.append(td);
    }
    t.append(tr);
  }
  wrap.append(t); host.append(wrap);
  const cur = t.querySelector('tr.today') as HTMLElement | null; if (cur) setTimeout(() => cur.scrollIntoView({ block: 'nearest' }), 0);
}

export function drawGrid(host: HTMLElement, d: RosterData, onCell?: (row: Row, c: Cell) => void, opts: GridOpts = {}) {
  const keep = host.querySelector('.rg-wrap') as HTMLElement | null; const keepLeft = keep ? keep.scrollLeft : -1;
  host.textContent = '';
  const wrap = el('div', '', 'rg-wrap' + (opts.fit ? ' rg-fit' : ''));
  const t = el('table', '', 'rg');
  const tp = !!opts.fit && typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;
  if (tp) {
    // phone: days down the side, people across the top (no sideways scrolling)
    t.classList.add('rg-tp');
    const hr = el('tr'); hr.append(el('th', 'วัน', 'rg-name'));
    for (const r of d.staff) hr.append(el('th', r.name.split(' ')[0] + (r.me ? ' (ฉัน)' : ''), 'rg-pn'));
    t.append(hr);
    const n = d.staff[0]?.days.length || 0;
    for (let i = 0; i < n; i++) {
      const c0 = d.staff[0].days[i];
      const tr = el('tr', '', (c0.dow === 0 || c0.dow === 6 ? 'we ' : '') + (c0.day === d.today ? 'today' : ''));
      const dn = el('td', '', 'rg-name rg-dn'); dn.append(el('b', String(Number(c0.day.slice(8)))), el('small', DN[c0.dow])); tr.append(dn);
      for (const r of d.staff) {
        const c = r.days[i]; const inf = cellInfo(c, d.types);
        const td = el('td', '', 'rg-cell' + (c.custom ? ' cu' : ''));
        const b = el('span', '', 'rg-chip rg-tpchip'); b.style.color = inf.color; if (inf.bg) b.style.background = inf.bg;
        b.append(el('b', inf.text), c.work && !c.leave && c.start ? el('small', c.start + '–' + c.end) : el('small', c.leave ? 'ลา' : 'หยุด'));
        td.append(b);
        if (onCell) { td.tabIndex = 0; td.setAttribute('role', 'button'); td.onclick = () => onCell(r, c); }
        tr.append(td);
      }
      t.append(tr);
    }
  } else {
  const head = el('tr');
  const th0 = el('th', 'พนักงาน', 'rg-name'); head.append(th0);
  for (const c of d.staff[0]?.days || []) {
    const th = el('th', '', 'rg-day' + (c.dow === 0 || c.dow === 6 ? ' we' : '') + (c.day === d.today ? ' today' : ''));
    th.append(el('span', String(Number(c.day.slice(8)))), el('small', DN[c.dow]));
    if (opts.onCol) { th.style.cursor = 'pointer'; th.title = 'เลือกทั้งคอลัมน์'; th.onclick = () => opts.onCol!(c.day); }
    head.append(th);
  }
  t.append(head);
  const rows = [...d.staff].sort((a, b) => Number(b.me) - Number(a.me));
  for (const r of rows) {
    const tr = el('tr', '', r.me ? 'me' : '');
    const nameTd = el('td', (opts.fit ? r.name.split(' ')[0] : r.name) + (r.me ? ' (ฉัน)' : ''), 'rg-name'); nameTd.title = r.name;
    if (opts.onRow) { nameTd.style.cursor = 'pointer'; nameTd.title = 'เลือกทั้งเดือนของคนนี้'; nameTd.onclick = () => opts.onRow!(r); }
    tr.append(nameTd);
    for (const c of r.days) {
      const i = cellInfo(c, d.types);
      const td = el('td', '', 'rg-cell' + (c.dow === 0 || c.dow === 6 ? ' we' : '') + (c.day === d.today ? ' today' : '') + (c.custom ? ' cu' : '') + (opts.selected?.has(r.id + '|' + c.day) ? ' sel' : ''));
      const b = el('span', i.text, 'rg-chip'); b.title = i.title; b.style.color = i.color; if (i.bg) b.style.background = i.bg;
      td.append(b);
      if (onCell) { td.tabIndex = 0; td.setAttribute('role', 'button'); td.setAttribute('aria-label', `${r.name} ${c.day} ${i.title}`); td.onclick = () => onCell(r, c); td.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCell(r, c); } }; }
      tr.append(td);
    }
    t.append(tr);
  }
  }
  wrap.append(t); host.append(wrap);
  const lg = el('div', '', 'rg-legend');
  for (const ty of d.types) { const s = el('span', '', 'rg-lg'); const c = el('span', ty.short, 'rg-chip'); c.style.background = ty.color; c.style.color = '#fff'; s.append(c, ` ${ty.name} ${ty.shift_start}–${ty.shift_end}`); lg.append(s); }
  const a = el('span', '', 'rg-lg'); const ac = el('span', '•', 'rg-chip'); ac.style.background = '#ece4ff'; ac.style.color = '#5b21b6'; a.append(ac, ' ตามเวลาปกติของตัวเอง'); lg.append(a);
  const b2 = el('span', '', 'rg-lg'); const bc = el('span', 'ล', 'rg-chip'); bc.style.background = '#fff1cc'; bc.style.color = '#8a5a00'; b2.append(bc, ' ลา'); lg.append(b2);
  const c2 = el('span', '', 'rg-lg'); c2.append(el('span', '–', 'rg-chip'), ' วันหยุด'); lg.append(c2);
  host.append(lg);
  const cur = wrap.querySelector('th.today');
  if (opts.fit) return;
  if (keepLeft >= 0) wrap.scrollLeft = keepLeft; else if (cur) wrap.scrollLeft = Math.max(0, (cur as HTMLElement).offsetLeft - 140);
}

export interface CalOpts { selected?: Set<string>; onDow?: (dow: number) => void }
// Google-Calendar style month view for one person.
export function drawCalendar(host: HTMLElement, d: RosterData, staffId: number, onCell?: (row: Row, c: Cell) => void, opts: CalOpts = {}) {
  host.textContent = '';
  const row = d.staff.find((x) => x.id === staffId) || d.staff[0];
  if (!row) { host.append(el('p', 'ยังไม่มีพนักงาน')); return; }
  const grid = el('div', '', 'cal');
  DN.forEach((n, i) => {
    const h = el('div', n, 'cal-dow' + (i === 0 || i === 6 ? ' we' : ''));
    if (opts.onDow) { h.style.cursor = 'pointer'; h.title = 'เลือกทุกวัน' + n + 'ในเดือนนี้'; h.onclick = () => opts.onDow!(i); }
    grid.append(h);
  });
  for (let i = 0; i < row.days[0].dow; i++) grid.append(el('div', '', 'cal-cell blank'));
  for (const c of row.days) {
    const cell = el('div', '', 'cal-cell' + (c.dow === 0 || c.dow === 6 ? ' we' : '') + (c.day === d.today ? ' today' : '') + (c.custom ? ' cu' : '') + (opts.selected?.has(row.id + '|' + c.day) ? ' sel' : ''));
    cell.append(el('span', String(Number(c.day.slice(8))), 'cal-n'));
    const i = cellInfo(c, d.types);
    if (c.leave) { const ch = el('span', 'ลา ' + c.leave.replace('ลา', ''), 'cal-chip'); ch.style.background = '#fff1cc'; ch.style.color = '#8a5a00'; cell.append(ch); }
    else if (c.work) {
      const t = d.types.find((x) => x.id === c.type);
      const ch = el('span', t ? t.name.replace('กะ', '') : 'ปกติ', 'cal-chip'); ch.style.background = t ? t.color : '#ece4ff'; ch.style.color = t ? '#fff' : '#5b21b6';
      cell.append(ch);
    } else cell.append(el('span', 'หยุด', 'cal-off'));
    cell.title = i.title;
    if (onCell) { cell.tabIndex = 0; cell.setAttribute('role', 'button'); cell.setAttribute('aria-label', `${row.name} ${c.day} ${i.title}`); cell.onclick = () => onCell(row, c); cell.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCell(row, c); } }; }
    grid.append(cell);
  }
  host.append(grid);
  // legend: colour -> shift and times (kept out of the cells so they stay compact)
  const lg = el('div', '', 'rg-legend');
  for (const ty of d.types) { const sp = el('span', '', 'rg-lg'); const c = el('span', ty.name.replace('กะ', ''), 'cal-chip'); c.style.background = ty.color; c.style.color = '#fff'; sp.append(c, ` ${ty.shift_start}–${ty.shift_end}`); lg.append(sp); }
  const a = el('span', '', 'rg-lg'); const ac = el('span', 'ปกติ', 'cal-chip'); ac.style.background = '#ece4ff'; ac.style.color = '#5b21b6'; a.append(ac, ' เวลาปกติของตัวเอง'); lg.append(a);
  const b2 = el('span', '', 'rg-lg'); const bc = el('span', 'ลา', 'cal-chip'); bc.style.background = '#fff1cc'; bc.style.color = '#8a5a00'; b2.append(bc, ' ลา'); lg.append(b2);
  host.append(lg);
}

export const GRID_CSS = `
.rg-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 14px; background: #fff; }
.rg { border-collapse: separate; border-spacing: 0; width: max-content; min-width: 100%; font-size: .85rem; }
.rg th, .rg td { border-bottom: 1px solid var(--line); padding: 4px 2px; text-align: center; }
.rg .rg-name { position: sticky; left: 0; z-index: 2; background: #fff; text-align: left; padding: 6px 10px; min-width: 112px; max-width: 132px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-right: 2px solid var(--gold-soft); }
.rg tr.me .rg-name { background: var(--cream-2); font-weight: 700; color: var(--deep); }
.rg th.rg-day { min-width: 34px; font-weight: 600; }
.rg th.rg-day small { display: block; font-weight: 400; color: var(--muted); }
.rg .we { background: #faf6ff; }
.rg th.today, .rg td.today { box-shadow: inset 2px 0 0 var(--gold-2), inset -2px 0 0 var(--gold-2); }
.rg-chip { display: inline-block; min-width: 26px; padding: 3px 4px; border-radius: 8px; font-weight: 700; line-height: 1.2; }
.rg td.cu .rg-chip { outline: 2px dashed rgba(0,0,0,.18); outline-offset: 1px; }
.rg-cell[role=button] { cursor: pointer; }
.rg-cell[role=button]:hover, .rg-cell[role=button]:focus-visible { background: var(--plum-soft); outline: none; }
.rg td.sel { background: #ffe9a8 !important; box-shadow: inset 0 0 0 2px var(--gold); }
.cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; background: #fff; }
.cal-dow { text-align: center; padding: 5px 0; font-size: .85rem; font-weight: 700; color: var(--deep); background: var(--cream-2); border-bottom: 1px solid var(--line); }
.cal-dow.we { color: #be123c; }
.cal-cell { min-height: 50px; padding: 2px 3px; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.cal-cell:nth-child(7n) { border-right: 0; }
.cal-cell.blank { background: #fbf9f4; }
.cal-cell.we { background: #faf6ff; }
.cal-cell.cu { background-image: linear-gradient(135deg, rgba(168,116,20,.14) 0 14px, transparent 14px); }
.cal-cell[role=button] { cursor: pointer; }
.cal-cell[role=button]:hover, .cal-cell[role=button]:focus-visible { background: var(--plum-soft); outline: none; }
.cal-n { align-self: flex-start; min-width: 18px; height: 18px; line-height: 18px; text-align: center; border-radius: 50%; font-size: .74rem; font-weight: 600; }
.cal-cell.today .cal-n { background: var(--deep); color: #fff; }
.cal-chip { display: block; padding: 0 4px; border-radius: 5px; font-size: .68rem; line-height: 1.35; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cal-time { font-size: .62rem; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cal-off { font-size: .64rem; color: #9a8fb5; padding-left: 4px; }
.cal-cell.sel { background: #ffe9a8 !important; box-shadow: inset 0 0 0 2px var(--gold); }
@media (max-width: 560px) { .cal-cell { min-height: 46px; } .cal-chip { font-size: .62rem; padding: 0 2px; } }
.view-tabs { display: inline-flex; border: 2px solid var(--deep); border-radius: 999px; overflow: hidden; }
.view-tabs button { border: 0; background: #fff; color: var(--deep); padding: 8px 16px; font: inherit; font-weight: 600; cursor: pointer; }
.view-tabs button[aria-pressed=true] { background: var(--deep); color: #fff; }
.rg-tp { table-layout: auto; }
.rg-tp .rg-name { width: 44px; min-width: 0; text-align: center; padding: 2px; }
.rg-tp th.rg-pn { font-size: .78rem; padding: 6px 2px; color: var(--deep); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 90px; }
.rg-tp .rg-dn b { display: block; font-size: 1rem; line-height: 1.1; } .rg-tp .rg-dn small { color: var(--muted); font-size: .7rem; }
.rg-tp tr.we .rg-name { background: #f6f1ff; } .rg-tp tr.we td { background: #faf7ff; }
.rg-tp tr.today td { background: var(--cream-2); box-shadow: inset 0 2px 0 var(--gold-2), inset 0 -2px 0 var(--gold-2); }
.rg-fit .rg-tpchip { display: block; padding: 4px 2px; font-size: .9rem; margin: 2px 3px; border-radius: 8px; }
.rg-fit .rg-tpchip b { display: block; line-height: 1.1; } .rg-fit .rg-tpchip small { display: block; font-size: .62rem; font-weight: 600; opacity: .9; }
.bd { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: .85rem; }
.bd th { background: var(--cream-2); padding: 8px 4px; text-align: center; color: var(--deep); position: sticky; top: 0; z-index: 1; }
.bd th b { display: block; font-size: .85rem; } .bd th small { display: block; font-weight: 400; color: var(--muted); font-size: .68rem; }
.bd td { border-bottom: 1px solid var(--line); padding: 4px 3px; vertical-align: top; text-align: center; }
.bd .bd-day { width: 44px; background: #fff; text-align: center; padding: 4px 2px; }
.bd .bd-day b { display: block; font-size: 1rem; line-height: 1.1; color: var(--deep); } .bd .bd-day small { color: var(--muted); font-size: .7rem; }
.bd tr.we td { background: #faf7ff; } .bd tr.we td.bd-day { background: #f1eaff; }
.bd tr.today td { background: var(--cream-2); box-shadow: inset 0 2px 0 var(--gold-2), inset 0 -2px 0 var(--gold-2); }
.bd-n { display: block; margin: 2px 0; padding: 4px 3px; border-radius: 8px; font-weight: 700; font-size: .82rem; line-height: 1.15; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.bd-n small { display: block; font-size: .6rem; font-weight: 600; opacity: .85; }
.bd-n.me { outline: 2px solid var(--gold-2); outline-offset: 1px; }
.bd-wrap { max-height: 78vh; overflow-y: auto; }
/* fit: whole month visible with no horizontal scroll */
.rg-fit { overflow-x: hidden; }
.rg-fit .rg { table-layout: fixed; width: 100%; font-size: .72rem; }
.rg-fit .rg-name { width: 84px; min-width: 0; max-width: none; padding: 4px 6px; font-size: .8rem; position: static; }
.rg-fit th.rg-day { min-width: 0; padding: 3px 0; font-size: .64rem; }
.rg-fit th.rg-day small { font-size: .5rem; }
.rg-fit td { padding: 2px 0 !important; }
.rg-fit .rg-chip { display: block; min-width: 0; margin: 1px; padding: 3px 0; font-size: .62rem; border-radius: 4px; text-align: center; }
@media (max-width: 640px) {
  .rg-fit .rg-name { width: 54px; font-size: .68rem; padding: 3px 3px; }
  .rg-fit th.rg-day small { display: none; }
  .rg-fit .rg-chip { font-size: .52rem; padding: 4px 0; margin: 0; border-radius: 2px; }
  .rg-fit th.rg-day { font-size: .5rem; }
}
.rg-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 10px 2px; font-size: .88rem; }
.rg-lg { display: inline-flex; align-items: center; gap: 4px; }
/* ---- pretty month card ---- */
.cal-card { padding: 0 !important; background: #fff; border: 1px solid var(--line); border-radius: 22px; box-shadow: 0 10px 30px rgba(91,33,182,.12); overflow: hidden; margin: 12px 0 14px; }
.cal-head { background: linear-gradient(135deg, #5b21b6, #461a94); color: #fff; padding: 14px 16px; display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; justify-content: space-between; border-bottom: 3px solid var(--gold-2); }
.cal-title { display: flex; align-items: center; gap: 8px; }
.cal-title h2 { margin: 0; color: #fff; font-size: 1.3rem; min-width: 8.5ch; text-align: center; }
.cal-nav { width: 38px; height: 38px; border-radius: 50%; border: 1.5px solid rgba(255,255,255,.55); background: rgba(255,255,255,.12); color: #fff; font-size: 1.4rem; line-height: 1; cursor: pointer; padding: 0 0 3px; }
.cal-nav:hover { background: rgba(255,255,255,.25); }
.cal-today { border-radius: 999px; border: 1.5px solid var(--gold-2); background: transparent; color: var(--gold-2); padding: 7px 14px; font: inherit; font-weight: 700; cursor: pointer; }
.cal-today:hover { background: var(--gold-2); color: var(--deep-2); }
.cal-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.cal-head .view-tabs { border-color: rgba(255,255,255,.7); }
.cal-head .view-tabs button { background: transparent; color: #fff; padding: 7px 14px; }
.cal-head .view-tabs button[aria-pressed=true] { background: #fff; color: var(--deep); }
.cal-head select { border-radius: 999px; padding: 8px 14px; border: 0; font-weight: 600; max-width: 100%; flex: 1 1 140px; min-width: 0; }
.cal-head select[hidden] { display: none; }
.cal-body { padding: 12px; }
.cal-body .cal, .cal-body .rg-wrap { border-radius: 14px; }
.cal-body .rg-legend { margin: 12px 4px 2px; }
.cal-detail[hidden] { display: none; }
.cal-detail { display: flex; flex-direction: column; gap: 2px; background: #fff; border: 2px solid var(--gold-2); border-radius: 16px; padding: 10px 14px; margin: 0 0 12px; }
.cal-detail b { color: var(--deep); }
.cal-cell { transition: background .12s; }
.cal-cell.today { background: var(--cream-2); box-shadow: inset 0 0 0 2px var(--gold-2); }
.cal-cell.we.today { background: var(--cream-2); }
.cal-chip { box-shadow: 0 1px 2px rgba(0,0,0,.18); }
.cal-dow { letter-spacing: .02em; }
.cal-n { color: #4a3a6a; }
.cal-cell.today .cal-n { box-shadow: 0 2px 6px rgba(91,33,182,.4); }
`;
