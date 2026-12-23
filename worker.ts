// Cloudflare Worker: serves the static site (ASSETS) and handles the API:
//   POST .../api/visit      visit requests -> LINE Messaging API push
//   POST .../api/chat       AI assistant (Workers AI)
//   .../api/portal/*        family portal (D1)
//   .../api/admin/*         staff admin for the portal (D1)
// Secrets (`wrangler secret put`): LINE_CHANNEL_ACCESS_TOKEN, LINE_TO, ADMIN_PASSWORD.

import { Env, json, clean, sameOrigin, rateOk } from './worker/util';
import { handlePortal } from './worker/portal';
import { handleLine, pushText } from './worker/line';
import { runStockSchedule, recipients } from './worker/stock';

async function handleVisit(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  if (!sameOrigin(req)) return json({ ok: false, error: 'origin' }, 403);
  if (!(await rateOk(env.RL_VISIT, req))) return json({ ok: false, error: 'rate' }, 429);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ ok: false, error: 'bad' }, 400);
  }
  const f = (k: string, max: number) => clean(form.get(k), max);

  // Bot traps: honeypot field filled, or submitted faster than a human can type. Pretend success.
  const started = Number(f('t', 20));
  const tooFast = Number.isFinite(started) && started > 0 && Date.now() - started < 3000;
  if (f('website', 200) || tooFast) return json({ ok: true });

  const name = f('name', 80);
  const phoneRaw = f('phone', 30);
  const phone = phoneRaw.replace(/[^\d+]/g, '');
  const relation = f('relation', 60);
  const branch = f('branch', 60);
  const note = f('note', 300);
  const date = f('date', 40);
  const time = f('time', 40);
  const consent = f('consent', 10);

  const digits = phone.replace(/^\+66/, '0').replace(/\D/g, '');
  if (!name || digits.length < 9 || digits.length > 10 || !consent) return json({ ok: false, error: 'invalid' }, 422);

  // keep the request as a sales lead first, so it is never lost when LINE is unavailable
  let saved = false;
  if (env.DB) {
    const now = Math.floor(Date.now() / 1000);
    const detail = [date && `สะดวก ${date} ${time}`, note].filter(Boolean).join(' · ');
    try {
      await env.DB.prepare("INSERT INTO leads (name, phone, branch, relation, detail, source, status, created_at, updated_at) VALUES (?,?,?,?,?,'เว็บไซต์','new',?,?)")
        .bind(name, phoneRaw, branch, relation, detail, now, now).run();
      saved = true;
    } catch (e) {
      console.log('lead insert failed', String(e));
    }
  }

  const text = [
    '📋 คำขอนัดเยี่ยมชม MADA Nursinghome',
    `ชื่อ: ${name}`,
    `โทร: ${phoneRaw}`,
    branch && `สาขาที่สนใจ: ${branch}`,
    relation && `เกี่ยวข้องกับผู้ป่วย: ${relation}`,
    date && `วันที่สะดวก: ${date}`,
    time && `เวลาที่สะดวก: ${time}`,
    note && `อาการโดยสังเขป: ${note}`,
  ]
    .filter(Boolean)
    .join('\n');

  const extra = env.DB ? await recipients(env).catch(() => []) : [];
  if (extra.length) await pushText(env, extra, text);
  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !env.LINE_TO) return saved || extra.length ? json({ ok: true }) : json({ ok: false, error: 'not_configured' }, 503);

  try {
    const res = await fetch(env.LINE_API_URL || 'https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
      body: JSON.stringify({ to: env.LINE_TO, messages: [{ type: 'text', text }] }),
    });
    if (!res.ok && !saved) return json({ ok: false, error: 'line', status: res.status }, 502);
  } catch {
    if (!saved) return json({ ok: false, error: 'line' }, 502);
  }
  return json({ ok: true });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    const i = pathname.indexOf('/api/');
    if (i >= 0) {
      const base = pathname.slice(0, i); // '/mada' while testing, '' after go-live
      const route = pathname.slice(i + 5).replace(/\/$/, '');
      if (route === 'visit') return handleVisit(req, env);
      if (route === 'line') return handleLine(req, env);
      // AI chat widget is switched off for now (LINE bot planned): if (route === 'chat') return handleChat(req, env);
      if (route.startsWith('portal/') || route.startsWith('admin/') || route.startsWith('student/')) return handlePortal(req, env, base, route);
      return json({ ok: false, error: 'not_found' }, 404);
    }
    return env.ASSETS.fetch(req);
  },
  // cron: stock-check reminders
  async scheduled(_c: unknown, env: Env): Promise<void> {
    await runStockSchedule(env);
  },
};
