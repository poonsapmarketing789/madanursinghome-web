// LINE Official Account integration: webhook (contacts), push notifications to bound family members.
import { Env, json } from './util';
import { careRows } from '../src/data/care';

const API = (env: Env) => env.LINE_API_BASE || 'https://api.line.me';
const nowSec = () => Math.floor(Date.now() / 1000);

async function lineCall(env: Env, path: string, body?: unknown): Promise<Response | null> {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) return null;
  try {
    return await fetch(API(env) + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return null;
  }
}

export const pushText = (env: Env, to: string[], text: string) =>
  to.length ? lineCall(env, '/v2/bot/message/multicast', { to, messages: [{ type: 'text', text }] }) : Promise.resolve(null);

export async function profileName(env: Env, uid: string): Promise<string> {
  const p = await lineCall(env, '/v2/bot/profile/' + encodeURIComponent(uid));
  if (!p?.ok) { console.log('line profile failed', p?.status ?? 'no response'); return ''; }
  return String(((await p.json().catch(() => ({}))) as any).displayName || '').slice(0, 80);
}

const reply = (env: Env, token: string, text: string) => lineCall(env, '/v2/bot/message/reply', { replyToken: token, messages: [{ type: 'text', text }] });

async function validSignature(secret: string, raw: string, sig: string): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  let b = '';
  for (const x of mac) b += String.fromCharCode(x);
  const want = btoa(b);
  if (want.length !== sig.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return d === 0;
}

const WELCOME = 'ขอบคุณที่เพิ่มเพื่อน MADA Nursinghome ค่ะ เจ้าหน้าที่จะเชื่อมบัญชีของคุณกับบันทึกการดูแลให้เร็วๆ นี้ หากต้องการสอบถามกรุณาโทรหาศูนย์ได้เลยค่ะ';
const BOUND = 'รับข้อความแล้วค่ะ ระบบจะแจ้งเตือนเมื่อมีบันทึกการดูแลใหม่ หากไม่ต้องการรับ พิมพ์ "เลิกรับ"';

export async function handleLine(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  if (!env.DB || !env.LINE_CHANNEL_SECRET) return json({ ok: false, error: 'not_configured' }, 503);
  const raw = await req.text();
  if (raw.length > 200_000 || !(await validSignature(env.LINE_CHANNEL_SECRET, raw, req.headers.get('x-line-signature') || ''))) {
    return json({ ok: false, error: 'signature' }, 401);
  }
  let events: any[] = [];
  try { events = JSON.parse(raw).events || []; } catch { /* empty */ }

  for (const ev of events.slice(0, 50)) {
    const uid: string | undefined = ev?.source?.userId;
    if (!uid) continue;
    const now = nowSec();

    if (ev.type === 'unfollow') {
      await env.DB.prepare('DELETE FROM line_contacts WHERE line_user_id = ? AND family_id IS NULL').bind(uid).run();
      await env.DB.prepare('UPDATE line_contacts SET notify = 0 WHERE line_user_id = ?').bind(uid).run();
      continue;
    }
    if (ev.type !== 'follow' && ev.type !== 'message') continue;

    let row = await env.DB.prepare('SELECT family_id, notify, display_name FROM line_contacts WHERE line_user_id = ?').bind(uid).first<{ family_id: number | null; notify: number; display_name: string }>();
    if (!row) {
      const name = await profileName(env, uid);
      await env.DB.prepare('INSERT OR IGNORE INTO line_contacts (line_user_id, display_name, first_seen, last_seen) VALUES (?,?,?,?)').bind(uid, name, now, now).run();
      row = { family_id: null, notify: 1, display_name: name };
    } else {
      await env.DB.prepare('UPDATE line_contacts SET last_seen = ? WHERE line_user_id = ?').bind(now, uid).run();
      if (!row.display_name) {
        const name = await profileName(env, uid);
        if (name) await env.DB.prepare('UPDATE line_contacts SET display_name = ? WHERE line_user_id = ?').bind(name, uid).run();
      }
      if (ev.type === 'follow') await env.DB.prepare('UPDATE line_contacts SET notify = 1 WHERE line_user_id = ?').bind(uid).run();
    }

    if (!ev.replyToken) continue;
    const text = ev.type === 'message' && ev.message?.type === 'text' ? String(ev.message.text || '').trim() : '';
    if (row.family_id && text.includes('เลิกรับ')) {
      await env.DB.prepare('UPDATE line_contacts SET notify = 0 WHERE line_user_id = ?').bind(uid).run();
      await reply(env, ev.replyToken, 'หยุดการแจ้งเตือนแล้วค่ะ หากต้องการรับอีกครั้ง พิมพ์ "รับแจ้งเตือน"');
    } else if (row.family_id && text.includes('รับแจ้งเตือน')) {
      await env.DB.prepare('UPDATE line_contacts SET notify = 1 WHERE line_user_id = ?').bind(uid).run();
      await reply(env, ev.replyToken, 'เปิดการแจ้งเตือนแล้วค่ะ');
    } else {
      await reply(env, ev.replyToken, row.family_id ? BOUND : WELCOME);
    }
  }
  return json({ ok: true });
}

// Send a new care note (full details) to the bound, opted-in family members of a resident.
const KIND: Record<string, string> = { daily: 'สรุปประจำวัน', health: 'สุขภาพ', activity: 'กิจกรรม', meal: 'อาหาร', appointment: 'นัดหมาย', notice: 'แจ้งให้ทราบ' };

export async function notifyResidentFamilies(env: Env, residentId: number, link: string, u: { kind: string; body: string; vitals: string; data?: Record<string, string | number> }): Promise<number> {
  if (!env.DB || !env.LINE_CHANNEL_ACCESS_TOKEN) return 0;
  const rows = (
    await env.DB.prepare(
      'SELECT c.line_user_id AS id FROM line_contacts c JOIN family_users f ON f.id = c.family_id WHERE f.resident_id = ? AND c.notify = 1',
    ).bind(residentId).all()
  ).results as { id: string }[];
  const ids = rows.map((r) => r.id);
  if (!ids.length) return 0;
  const res = await env.DB.prepare('SELECT name FROM residents WHERE id = ?').bind(residentId).first<{ name: string }>();
  const when = new Date().toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' });
  const lines: string[] = [`MADA Nursinghome · ${KIND[u.kind] || u.kind}`];
  if (res?.name) lines.push(`ผู้ป่วย: ${res.name}`);
  lines.push(when, '');
  for (const [k, v] of careRows(u.data)) lines.push(`• ${k}: ${v}`);
  if (u.body) lines.push(...(lines[lines.length - 1] === '' ? [] : ['']), u.body);
  if (u.vitals) lines.push('', u.vitals);
  lines.push('', `ดูประวัติทั้งหมด: ${link}`, 'พิมพ์ "เลิกรับ" เพื่อหยุดแจ้งเตือน');
  const text = lines.join('\n').slice(0, 4900);
  let sent = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const r = await pushText(env, chunk, text);
    if (r?.ok) sent += chunk.length;
  }
  return sent;
}
