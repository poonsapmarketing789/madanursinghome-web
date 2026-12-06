// Cloudflare Worker: serves the static site (ASSETS) and handles POST .../api/visit,
// forwarding visit requests to LINE via the Messaging API push endpoint.
// Secrets (set with `wrangler secret put`): LINE_CHANNEL_ACCESS_TOKEN, LINE_TO (user or group id).

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  LINE_CHANNEL_ACCESS_TOKEN?: string;
  LINE_TO?: string;
  LINE_API_URL?: string; // override for local testing only
  RL_VISIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const clean = (v: FormDataEntryValue | null, max: number) =>
  (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

async function handleVisit(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);

  // Same-origin only (browsers always send Origin on POST fetches).
  const origin = req.headers.get('origin');
  if (!origin || new URL(origin).host !== new URL(req.url).host) return json({ ok: false, error: 'origin' }, 403);

  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  if (env.RL_VISIT) {
    try {
      const { success } = await env.RL_VISIT.limit({ key: ip });
      if (!success) return json({ ok: false, error: 'rate' }, 429);
    } catch {
      /* binding unavailable: continue */
    }
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ ok: false, error: 'bad' }, 400);
  }

  // Bot traps: honeypot field filled, or submitted faster than a human can type. Pretend success.
  const started = Number(clean(form.get('t'), 20));
  const tooFast = Number.isFinite(started) && started > 0 && Date.now() - started < 3000;
  if (clean(form.get('website'), 200) || tooFast) return json({ ok: true });

  const name = clean(form.get('name'), 80);
  const phoneRaw = clean(form.get('phone'), 30);
  const phone = phoneRaw.replace(/[^\d+]/g, '');
  const relation = clean(form.get('relation'), 60);
  const note = clean(form.get('note'), 300);
  const date = clean(form.get('date'), 40);
  const time = clean(form.get('time'), 40);
  const consent = clean(form.get('consent'), 10);

  const digits = phone.replace(/^\+66/, '0').replace(/\D/g, '');
  if (!name || digits.length < 9 || digits.length > 10 || !consent) return json({ ok: false, error: 'invalid' }, 422);

  if (!env.LINE_CHANNEL_ACCESS_TOKEN || !env.LINE_TO) return json({ ok: false, error: 'not_configured' }, 503);

  const text = [
    '📋 คำขอนัดเยี่ยมชม MADA Nursinghome',
    `ชื่อ: ${name}`,
    `โทร: ${phoneRaw}`,
    relation && `เกี่ยวข้องกับผู้ป่วย: ${relation}`,
    date && `วันที่สะดวก: ${date}`,
    time && `ช่วงเวลา: ${time}`,
    note && `อาการโดยสังเขป: ${note}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const res = await fetch(env.LINE_API_URL || 'https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}` },
      body: JSON.stringify({ to: env.LINE_TO, messages: [{ type: 'text', text }] }),
    });
    if (!res.ok) return json({ ok: false, error: 'line', status: res.status }, 502);
  } catch {
    return json({ ok: false, error: 'line' }, 502);
  }
  return json({ ok: true });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname.endsWith('/api/visit')) return handleVisit(req, env);
    return env.ASSETS.fetch(req);
  },
};
