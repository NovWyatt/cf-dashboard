// cf-dashboard — xem tài khoản Cloudflare đang chạy gì, đã dùng bao nhiêu so với hạn mức và cảnh báo vận hành.
//
// Secret cần đặt (wm w secret put <TÊN>):
//   CF_API_TOKEN   API token chỉ đọc của tài khoản (quyền: xem limits.js → PERMISSIONS)
//   DASH_PASSWORD  mật khẩu xem dashboard (cũng dùng làm Bearer token cho /api/summary và /api/alerts)

import { collect } from './collect.js';
import { analyze } from './analyze.js';
import { dashboard, loginPage, setupPage, errorPage } from './render.js';
import { PERMISSIONS } from './limits.js';

const COOKIE = 'cfd_session';
const SESSION_DAYS = 30;
const MIN_REFRESH_SECONDS = 60; // chặn bấm "Làm mới" liên tục làm cạn hạn mức GraphQL

const enc = new TextEncoder();

function securityHeaders(nonce = null) {
  const scriptSrc = nonce ? ` script-src 'nonce-${nonce}';` : '';
  return {
    'content-security-policy': `default-src 'none';${scriptSrc} style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'private, no-store',
  };
}

const html = (body, status = 200, extra = {}, nonce = null) => new Response(body, {
  status,
  headers: { 'content-type': 'text/html; charset=utf-8', ...securityHeaders(nonce), ...extra },
});
const redirect = (to, extra = {}) => new Response(null, { status: 303, headers: { location: to, ...securityHeaders(), ...extra } });
const jsonRes = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj, null, 2), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', ...securityHeaders(), ...extra },
});

// ---------- phiên đăng nhập & xác thực API ----------

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function makeNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return b64url(bytes);
}

async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}

async function sameSecret(a, b) {
  // So sánh băm SHA-256 để hai bên luôn cùng độ dài, rồi so sánh thời gian cố định.
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

async function newSession(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const value = `${exp}.${await hmac(env.DASH_PASSWORD, `session:${exp}`)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

async function validSession(request, env) {
  const value = readCookie(request, COOKIE);
  if (!value) return false;
  const [exp, sig] = value.split('.');
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return sameSecret(sig, await hmac(env.DASH_PASSWORD, `session:${exp}`));
}

async function validBearer(request, env) {
  const auth = request.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  return sameSecret(m[1].trim(), env.DASH_PASSWORD);
}

// ---------- dữ liệu (có bộ đệm) ----------

async function getSummary(request, env, ctx, force) {
  const cache = caches.default;
  const key = new Request(new URL('/__cache/summary', request.url).toString());
  const ttl = Number(env.CACHE_SECONDS) || 300;
  const hit = await cache.match(key);
  if (hit) {
    const age = (Date.now() - Date.parse(hit.headers.get('x-generated'))) / 1000;
    if (!force || age < MIN_REFRESH_SECONDS) {
      return { summary: await hit.json(), cachedAt: hit.headers.get('x-generated'), fromCache: true };
    }
  }

  const raw = await collect(env);
  if (!raw.account.ok && !raw.scripts.ok) {
    throw new Error(`Cloudflare từ chối token (${raw.account.error}). Kiểm tra lại CF_API_TOKEN và ACCOUNT_ID.`);
  }
  // Hết hạn mức GraphQL: dùng tạm bản cũ nếu có.
  if (!raw.gql.ok && /budget|rate limit/i.test(raw.gql.error || '') && hit) {
    return { summary: await hit.json(), cachedAt: hit.headers.get('x-generated'), fromCache: true };
  }

  const summary = analyze(raw);
  const res = new Response(JSON.stringify(summary), {
    headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttl}`, 'x-generated': summary.generatedAt },
  });
  ctx.waitUntil(cache.put(key, res));
  return { summary, cachedAt: summary.generatedAt, fromCache: false };
}

function buildAlertsPayload(summary) {
  const worstMeter = summary.attention[0]?.status || 'ok';
  const a = summary.alerts || {};
  const hasBadHealth = (a.errorHot?.length || 0) > 0 || (a.failedPages?.length || 0) > 0;
  const hasWarnHealth = (a.cpuHot?.length || 0) > 0 || (a.d1Hot?.length || 0) > 0 || (a.subrequestHot?.length || 0) > 0;
  const status = worstMeter !== 'ok' ? worstMeter : hasBadHealth ? 'danger' : hasWarnHealth ? 'warn' : 'ok';
  return {
    status,
    generatedAt: summary.generatedAt,
    resetAt: summary.resetAt,
    account: summary.account,
    plan: summary.plan,
    billing: summary.billing,
    attention: summary.attention.map((m) => ({
      key: m.key, label: m.label, status: m.status, used: m.used, limit: m.limit, pct: m.pct,
      projected: m.projected, eta: m.eta, cost: m.cost,
    })),
    alerts: a,
    missingPermissions: summary.missingPermissions,
    problems: summary.problems,
  };
}

// ---------- router ----------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/favicon.ico') return new Response(null, { status: 204 });
    if (path === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });

    const needPassword = !env.DASH_PASSWORD;
    const needToken = !env.CF_API_TOKEN;
    if (needPassword) {
      return html(setupPage({ needPassword, needToken, permissions: [...new Set(Object.values(PERMISSIONS))] }), 503);
    }

    if (path === '/login' && request.method === 'POST') {
      const form = await request.formData().catch(() => null);
      const password = String(form?.get('password') || '');
      if (password && (await sameSecret(password, env.DASH_PASSWORD))) {
        return redirect('/', { 'set-cookie': await newSession(env) });
      }
      await new Promise((r) => setTimeout(r, 1000)); // làm chậm dò mật khẩu
      return html(loginPage('Sai mật khẩu.'), 401);
    }
    if (path === '/logout') {
      return redirect('/', { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
    }

    const isApi = path === '/api/summary' || path === '/api/alerts';
    const authed = (await validSession(request, env)) || (isApi && (await validBearer(request, env)));
    if (!authed) {
      if (isApi) return jsonRes({ error: 'Unauthorized' }, 401, { 'www-authenticate': 'Bearer' });
      return html(loginPage(), 401);
    }
    if (needToken) {
      if (isApi) return jsonRes({ error: 'CF_API_TOKEN not configured' }, 503);
      return html(setupPage({ needPassword: false, needToken: true, permissions: [...new Set(Object.values(PERMISSIONS))] }), 503);
    }

    try {
      if (path === '/refresh' && request.method === 'POST') {
        await getSummary(request, env, ctx, true);
        return redirect('/');
      }
      if (path === '/api/summary') {
        const { summary } = await getSummary(request, env, ctx, false);
        const extra = url.searchParams.get('download') === '1'
          ? { 'content-disposition': `attachment; filename="cf-summary-${summary.generatedAt.slice(0, 10)}.json"` }
          : {};
        return jsonRes(summary, 200, extra);
      }
      if (path === '/api/alerts') {
        const { summary } = await getSummary(request, env, ctx, false);
        return jsonRes(buildAlertsPayload(summary));
      }
      if (path === '/') {
        const data = await getSummary(request, env, ctx, false);
        const nonce = makeNonce();
        return html(dashboard(data.summary, { ...data, accountId: env.ACCOUNT_ID, nonce }), 200, {}, nonce);
      }
      return html(errorPage('Không có trang này.'), 404);
    } catch (e) {
      if (isApi) return jsonRes({ error: e.message || String(e) }, 502);
      return html(errorPage(e.message || String(e)), 502);
    }
  },
};
