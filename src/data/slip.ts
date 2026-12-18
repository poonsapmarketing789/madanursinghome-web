// Shared pay-slip renderer (screen + print) and money helpers.
import { monthTitle } from './rostergrid';

export interface Slip {
  staff_id: number; name: string; role: string; period: string; pay_type: 'month' | 'day' | 'hour'; rate: number; unset: boolean;
  stats: { present: number; late: number; lateMin: number; absent: number; leave: number; workHours: number; otHours: number };
  earnings: { label: string; amount: number }[]; deductions: { label: string; amount: number }[];
  gross: number; totalDeduct: number; net: number;
}
export const money = (n: number) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const TYPE_TH: Record<string, string> = { month: 'รายเดือน', day: 'รายวัน', hour: 'รายชั่วโมง' };

const el = (tag: string, text?: string, cls?: string) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };

export function renderSlip(s: Slip): HTMLElement {
  const root = el('article', '', 'slip');
  const head = el('header', '', 'slip-head');
  head.append(el('b', 'สลิปเงินเดือน'), el('span', 'MADA Nursinghome · งวด ' + monthTitle(s.period)));
  root.append(head);
  const who = el('div', '', 'slip-who');
  who.append(el('h3', s.name), el('p', `${s.role || '-'} · ${TYPE_TH[s.pay_type]} ${money(s.rate)} บาท`, 'sub'));
  root.append(who);
  const st = s.stats;
  const facts = el('ul', '', 'slip-facts');
  for (const t of [`มาทำงาน ${st.present} วัน`, `สาย ${st.late} ครั้ง (${st.lateMin} นาที)`, `ขาด ${st.absent} วัน`, `ลา ${st.leave} วัน`, `OT ${st.otHours} ชม.`]) facts.append(el('li', t));
  root.append(facts);
  const cols = el('div', '', 'slip-cols');
  const col = (title: string, rows: { label: string; amount: number }[], total: number, cls: string) => {
    const c = el('section', '', 'slip-col ' + cls); c.append(el('h4', title));
    if (!rows.length) c.append(el('p', 'ไม่มีรายการ', 'sub'));
    for (const r of rows) { const row = el('div', '', 'slip-row'); row.append(el('span', r.label), el('b', money(r.amount))); c.append(row); }
    const t = el('div', '', 'slip-row slip-total'); t.append(el('span', 'รวม'), el('b', money(total))); c.append(t);
    return c;
  };
  cols.append(col('รายได้', s.earnings, s.gross, 'in'), col('รายการหัก', s.deductions, s.totalDeduct, 'out'));
  root.append(cols);
  const net = el('div', '', 'slip-net'); net.append(el('span', 'รับสุทธิ'), el('b', money(s.net) + ' บาท'));
  root.append(net);
  if (s.unset) root.append(el('p', 'ยังไม่ได้ตั้งค่าจ้างของพนักงานคนนี้', 'slip-warn'));
  return root;
}

// Print one or many slips (one per page) via a print-only container.
export function printSlips(slips: Slip[]) {
  document.getElementById('slipPrint')?.remove();
  const host = el('div'); host.id = 'slipPrint';
  for (const s of slips) { const pg = el('div', '', 'slip-page'); pg.append(renderSlip(s)); host.append(pg); }
  document.body.append(host);
  const done = () => { host.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

export const SLIP_CSS = `
.slip { background: #fff; border: 1px solid var(--line); border-radius: 20px; box-shadow: 0 8px 24px rgba(91,33,182,.1); overflow: hidden; max-width: 640px; }
.slip-head { background: linear-gradient(135deg, #5b21b6, #461a94); color: #fff; padding: 14px 18px; display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; border-bottom: 3px solid var(--gold-2); }
.slip-head b { font-size: 1.15rem; } .slip-head span { opacity: .92; }
.slip-who { padding: 12px 18px 0; } .slip-who h3 { margin: 0; color: var(--deep); }
.slip-facts { list-style: none; margin: 8px 18px; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.slip-facts li { background: var(--cream-2); border: 1px solid var(--gold-soft); border-radius: 999px; padding: 3px 10px; font-size: .82rem; }
.slip-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding: 4px 18px 8px; }
.slip-col h4 { margin: 4px 0 6px; padding-bottom: 4px; border-bottom: 2px solid var(--gold-2); color: var(--deep); }
.slip-col.out h4 { border-color: #d98a8a; }
.slip-row { display: flex; justify-content: space-between; gap: 8px; padding: 4px 0; font-size: .9rem; border-bottom: 1px dashed var(--line); }
.slip-total { font-weight: 700; border-bottom: 0; padding-top: 8px; }
.slip-net { margin: 6px 18px 16px; padding: 12px 16px; border-radius: 14px; background: #fff3c4; border: 2px solid var(--gold-2); display: flex; justify-content: space-between; align-items: center; font-size: 1.05rem; }
.slip-net b { font-size: 1.5rem; color: var(--deep); }
.slip-warn { margin: 0 18px 14px; color: #b3261e; }
@media (max-width: 520px) { .slip-cols { grid-template-columns: 1fr; } }
#slipPrint { display: none; }
@media print {
  body > *:not(#slipPrint) { display: none !important; }
  #slipPrint { display: block !important; }
  .slip-page { page-break-after: always; padding: 10mm; }
  .slip { box-shadow: none; max-width: none; }
  .slip-head, .slip-net { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`;
