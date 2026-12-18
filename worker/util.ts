export interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  DB?: D1Database;
  AI?: { run(model: string, input: unknown): Promise<any> };
  ADMIN_PASSWORD?: string;
  LINE_CHANNEL_ACCESS_TOKEN?: string;
  LINE_TO?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  LINE_CHANNEL_SECRET?: string;
  LINE_API_BASE?: string; // override for local testing only
  LINE_API_URL?: string; // override for local testing only
  RL_VISIT?: Limiter;
  RL_CHAT?: Limiter;
  RL_LOGIN?: Limiter;
}
type Limiter = { limit(o: { key: string }): Promise<{ success: boolean }> };

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

export const clean = (v: unknown, max: number) =>
  (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

export const sameOrigin = (req: Request) => {
  const origin = req.headers.get('origin');
  try {
    return !!origin && new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
};

export async function rateOk(l: Limiter | undefined, req: Request, scope = ''): Promise<boolean> {
  if (!l) return true;
  try {
    const { success } = await l.limit({ key: (req.headers.get('cf-connecting-ip') || 'unknown') + scope });
    return success;
  } catch {
    return true;
  }
}

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const randomHex = (bytes = 32) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

export async function pbkdf2(secret: string, saltHex: string): Promise<string> {
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256));
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export function getCookie(req: Request, name: string): string {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : '';
}
export const setCookie = (name: string, value: string, maxAge: number, path: string) =>
  `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
