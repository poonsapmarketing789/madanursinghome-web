// Fixed fields of a daily care record. Shared by the staff form, the family portal, the worker (validation) and LINE/push messages.
export interface Num { key: string; label: string; unit: string; min: number; max: number; step?: number }
export interface Sel { key: string; label: string; options: string[] }
export interface Group { title: string; kinds: string[]; nums?: Num[]; sels?: Sel[] }

export const GROUPS: Group[] = [
  {
    title: 'สัญญาณชีพ',
    kinds: ['daily', 'health'],
    nums: [
      { key: 'sys', label: 'ความดันตัวบน', unit: 'mmHg', min: 50, max: 260 },
      { key: 'dia', label: 'ความดันตัวล่าง', unit: 'mmHg', min: 30, max: 160 },
      { key: 'pulse', label: 'ชีพจร', unit: 'ครั้ง/นาที', min: 20, max: 220 },
      { key: 'temp', label: 'อุณหภูมิ', unit: '°C', min: 32, max: 43, step: 0.1 },
      { key: 'spo2', label: 'ออกซิเจนในเลือด (SpO₂)', unit: '%', min: 50, max: 100 },
      { key: 'sugar', label: 'น้ำตาลในเลือด', unit: 'mg/dL', min: 20, max: 700 },
      { key: 'weight', label: 'น้ำหนัก', unit: 'กก.', min: 10, max: 250, step: 0.1 },
    ],
  },
  {
    title: 'อาหารและน้ำ',
    kinds: ['daily', 'meal'],
    sels: [
      { key: 'breakfast', label: 'อาหารเช้า', options: ['ทานหมด', 'ทานครึ่งหนึ่ง', 'ทานน้อย', 'ไม่ทาน', 'งดอาหาร'] },
      { key: 'lunch', label: 'อาหารกลางวัน', options: ['ทานหมด', 'ทานครึ่งหนึ่ง', 'ทานน้อย', 'ไม่ทาน', 'งดอาหาร'] },
      { key: 'dinner', label: 'อาหารเย็น', options: ['ทานหมด', 'ทานครึ่งหนึ่ง', 'ทานน้อย', 'ไม่ทาน', 'งดอาหาร'] },
      { key: 'water', label: 'การดื่มน้ำ', options: ['เพียงพอ', 'ค่อนข้างน้อย', 'น้อยมาก'] },
    ],
  },
  {
    title: 'การนอนและอารมณ์',
    kinds: ['daily'],
    sels: [
      { key: 'sleep', label: 'การนอน (คืนที่ผ่านมา)', options: ['หลับสนิท', 'หลับๆ ตื่นๆ', 'นอนไม่หลับ'] },
      { key: 'mood', label: 'อารมณ์', options: ['แจ่มใส', 'ปกติ', 'เงียบ ซึม', 'หงุดหงิด', 'กังวล'] },
    ],
  },
  {
    title: 'การขับถ่าย',
    kinds: ['daily'],
    sels: [
      { key: 'urine', label: 'ปัสสาวะ', options: ['ปกติ', 'น้อยกว่าปกติ', 'มากกว่าปกติ', 'ผิดปกติ'] },
      { key: 'stool', label: 'อุจจาระ', options: ['ปกติ', 'ท้องผูก', 'ถ่ายเหลว', 'ยังไม่ถ่ายวันนี้'] },
    ],
  },
  {
    title: 'การดูแลประจำวัน',
    kinds: ['daily'],
    sels: [
      { key: 'meds', label: 'การให้ยา', options: ['ได้รับยาครบ', 'ปฏิเสธยาบางมื้อ', 'ไม่ได้รับยา', 'แพทย์ปรับยา'] },
      { key: 'bath', label: 'การอาบน้ำ/ทำความสะอาด', options: ['อาบน้ำแล้ว', 'เช็ดตัวแล้ว', 'ยังไม่ได้อาบ'] },
      { key: 'move', label: 'การเคลื่อนไหว', options: ['ทำกายภาพบำบัดแล้ว', 'เดินโดยมีผู้พยุง', 'นั่งรถเข็น', 'นอนบนเตียง'] },
      { key: 'skin', label: 'ผิวหนัง', options: ['ปกติ', 'แดงเล็กน้อย', 'มีแผลกดทับ (กำลังดูแล)'] },
    ],
  },
];

const NUMS = GROUPS.flatMap((g) => g.nums || []);
const SELS = GROUPS.flatMap((g) => g.sels || []);

// Keep only known fields with valid values (used by the worker before saving).
export function cleanCare(raw: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  for (const n of NUMS) {
    const v = r[n.key];
    if (v === '' || v === null || v === undefined) continue;
    const x = Number(v);
    if (Number.isFinite(x) && x >= n.min && x <= n.max) out[n.key] = Math.round(x * 10) / 10;
  }
  for (const s of SELS) {
    const v = r[s.key];
    if (typeof v === 'string' && s.options.includes(v)) out[s.key] = v;
  }
  return out;
}

// [label, value] rows for display (portal, staff list, LINE, push).
export function careRows(data: unknown): [string, string][] {
  const d = (typeof data === 'string' ? safeParse(data) : data) as Record<string, any> | null;
  const rows: [string, string][] = [];
  if (!d) return rows;
  if (d.sys != null && d.dia != null) rows.push(['ความดัน', `${d.sys}/${d.dia} mmHg`]);
  else if (d.sys != null) rows.push(['ความดันตัวบน', `${d.sys} mmHg`]);
  else if (d.dia != null) rows.push(['ความดันตัวล่าง', `${d.dia} mmHg`]);
  for (const n of NUMS) if (n.key !== 'sys' && n.key !== 'dia' && d[n.key] != null) rows.push([n.label.replace(' (SpO₂)', ''), `${d[n.key]} ${n.unit}`]);
  for (const s of SELS) if (d[s.key]) rows.push([s.label.replace(' (คืนที่ผ่านมา)', ''), String(d[s.key])]);
  return rows;
}

function safeParse(s: string) {
  try { return JSON.parse(s); } catch { return null; }
}
