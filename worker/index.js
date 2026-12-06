const ALLOWED_ORIGINS = new Set([
  'https://yundev.space',
  'https://www.yundev.space',
  'https://tinh-luong.yundev.space',
  'https://yundev-tinh-luong.dungnvdilam.workers.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const DEFAULT_ALLOWED_ORIGIN = 'https://yundev.space';
const SESSION_ABSOLUTE_MAX_AGE_SEC = 14 * 24 * 60 * 60;
const MAX_SALARY_BODY_BYTES = 4096;
const ALLOWED_MODES = new Set(['gross-to-net', 'net-to-gross', 'unknown']);
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
});

function buildApiHeaders(request, extra = {}) {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : DEFAULT_ALLOWED_ORIGIN;
  return {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Origin': allowOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store, max-age=0',
    ...extra,
  };
}

export function handleConfigRequest(request, env = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 200,
      headers: buildApiHeaders(request),
    });
  }

  if (request.method !== 'GET') {
    return Response.json(
      { error: 'Method Not Allowed' },
      {
        status: 405,
        headers: buildApiHeaders(request, { Allow: 'GET, OPTIONS' }),
      },
    );
  }

  const supabaseUrl = env.SUPABASE_URL || env.VITE_SUPABASE_URL || '';
  const supabaseAnonKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  const turnstileSiteKey = env.TURNSTILE_SITE_KEY || '';

  return Response.json(
    {
      supabaseUrl,
      supabaseAnonKey,
      turnstileSiteKey,
    },
    {
      status: 200,
      headers: buildApiHeaders(request),
    },
  );
}

function fromBase64Url(str) {
  if (typeof str !== 'string' || str.length === 0) return null;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function getCookieValue(cookieHeader, name) {
  if (typeof cookieHeader !== 'string' || !cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === name) {
      const val = part.slice(eq + 1).trim();
      if (val) return val;
    }
  }
  return null;
}

export async function resolveOptionalUserId(request, env = {}, nowMs = Date.now()) {
  const jwtSecret = typeof env.AUTH_JWT_SECRET === 'string' ? env.AUTH_JWT_SECRET.trim() : '';
  if (!env.DB || jwtSecret.length < 16) {
    return null;
  }
  const token = getCookieValue(request.headers.get('cookie') || '', 'sb_access');
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;

  try {
    const headerBytes = fromBase64Url(parts[0]);
    const payloadBytes = fromBase64Url(parts[1]);
    const sigBytes = fromBase64Url(parts[2]);
    if (!headerBytes || !payloadBytes || !sigBytes) return null;

    const header = JSON.parse(TEXT_DECODER.decode(headerBytes));
    if (!header || header.alg !== 'HS256') return null;

    const key = await crypto.subtle.importKey(
      'raw',
      TEXT_ENCODER.encode(jwtSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      TEXT_ENCODER.encode(`${parts[0]}.${parts[1]}`),
    );
    if (!valid) return null;

    const payload = JSON.parse(TEXT_DECODER.decode(payloadBytes));
    const nowSec = Math.floor(nowMs / 1000);
    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      typeof payload.sid !== 'string' ||
      !payload.sid ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return null;
    }

    const row = await env.DB.prepare(
      'SELECT user_id, auth_time, expires_at, revoked_at FROM sessions WHERE id = ?1 LIMIT 1',
    )
      .bind(payload.sid)
      .first();

    if (
      !row ||
      row.revoked_at !== null ||
      row.expires_at <= nowSec ||
      nowSec - row.auth_time > SESSION_ABSOLUTE_MAX_AGE_SEC
    ) {
      return null;
    }
    return row.user_id || null;
  } catch {
    return null;
  }
}

function buildSalaryHeaders(request, extra = {}) {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : DEFAULT_ALLOWED_ORIGIN;
  return {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store, max-age=0',
    ...extra,
  };
}

export async function handleSalaryHistoryRequest(request, env = {}) {
  const origin = (request.headers.get('origin') || '').trim();
  const allowedOrigin = ALLOWED_ORIGINS.has(origin);

  if (request.method === 'OPTIONS') {
    if (origin && !allowedOrigin) {
      return Response.json(
        { ok: false, error: 'origin_forbidden' },
        { status: 403, headers: buildSalaryHeaders(request) },
      );
    }
    return new Response(null, { status: 204, headers: buildSalaryHeaders(request) });
  }

  if (request.method === 'POST') {
    if (!origin || !allowedOrigin) {
      return Response.json(
        { ok: false, error: 'origin_forbidden' },
        { status: 403, headers: buildSalaryHeaders(request) },
      );
    }

    if (env.RL_API && typeof env.RL_API.limit === 'function') {
      const ip = request.headers.get('cf-connecting-ip') || 'unknown';
      try {
        const outcome = await env.RL_API.limit({ key: `salary-post:${ip}` });
        if (outcome && outcome.success === false) {
          return Response.json(
            { ok: false, error: 'rate_limited' },
            { status: 429, headers: buildSalaryHeaders(request, { 'Retry-After': '60' }) },
          );
        }
      } catch {
        // Fail open on binding error
      }
    }

    let rawBytes;
    try {
      rawBytes = await request.arrayBuffer();
    } catch {
      return Response.json(
        { ok: false, error: 'invalid_payload' },
        { status: 400, headers: buildSalaryHeaders(request) },
      );
    }

    if (rawBytes.byteLength > MAX_SALARY_BODY_BYTES) {
      return Response.json(
        { ok: false, error: 'payload_too_large' },
        { status: 413, headers: buildSalaryHeaders(request) },
      );
    }

    let body;
    try {
      body = JSON.parse(TEXT_DECODER.decode(rawBytes));
    } catch {
      body = null;
    }

    const mode = body && typeof body.mode === 'string' && ALLOWED_MODES.has(body.mode) ? body.mode : null;
    const inputSalary = Number(body?.input_salary);
    const grossSalary = Number(body?.gross_salary);
    const netSalary = Number(body?.net_salary);

    if (
      !body ||
      !mode ||
      !Number.isFinite(inputSalary) ||
      !Number.isFinite(grossSalary) ||
      !Number.isFinite(netSalary) ||
      inputSalary < 0 ||
      inputSalary > 1e12 ||
      grossSalary < 0 ||
      grossSalary > 1e12 ||
      netSalary < 0 ||
      netSalary > 1e12
    ) {
      return Response.json(
        { ok: false, error: 'invalid_payload' },
        { status: 400, headers: buildSalaryHeaders(request) },
      );
    }

    if (!env.DB) {
      return Response.json(
        { ok: false, error: 'storage_unavailable' },
        { status: 503, headers: buildSalaryHeaders(request) },
      );
    }

    const userId = await resolveOptionalUserId(request, env);
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    try {
      await env.DB.prepare(
        'INSERT INTO salary_history (id, user_id, mode, input_salary, gross_salary, net_salary, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
      )
        .bind(id, userId, mode, inputSalary, grossSalary, netSalary, createdAt)
        .run();
    } catch {
      return Response.json(
        { ok: false, error: 'storage_error' },
        { status: 502, headers: buildSalaryHeaders(request) },
      );
    }

    return Response.json(
      { ok: true, id },
      { status: 201, headers: buildSalaryHeaders(request) },
    );
  }

  if (request.method === 'GET') {
    if (origin && !allowedOrigin) {
      return Response.json(
        { ok: false, error: 'origin_forbidden' },
        { status: 403, headers: buildSalaryHeaders(request) },
      );
    }

    const userId = await resolveOptionalUserId(request, env);
    if (!userId) {
      return Response.json(
        { ok: false, error: 'unauthorized' },
        { status: 401, headers: buildSalaryHeaders(request) },
      );
    }

    if (!env.DB) {
      return Response.json(
        { ok: false, error: 'storage_unavailable' },
        { status: 503, headers: buildSalaryHeaders(request) },
      );
    }

    try {
      const res = await env.DB.prepare(
        'SELECT id, mode, input_salary, gross_salary, net_salary, created_at FROM salary_history WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 20',
      )
        .bind(userId)
        .all();
      return Response.json(
        { ok: true, items: Array.isArray(res?.results) ? res.results : [] },
        { status: 200, headers: buildSalaryHeaders(request) },
      );
    } catch {
      return Response.json(
        { ok: false, error: 'storage_error' },
        { status: 502, headers: buildSalaryHeaders(request) },
      );
    }
  }

  return Response.json(
    { ok: false, error: 'method_not_allowed' },
    { status: 405, headers: buildSalaryHeaders(request, { Allow: 'GET, POST, OPTIONS' }) },
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/health' || url.pathname === '/api/health/') {
      return Response.json(
        {
          ok: true,
          runtime: 'cloudflare-workers',
          bindings: {
            d1: Boolean(env?.DB),
            rate_limit: Boolean(env?.RL_API),
          },
        },
        {
          status: 200,
          headers: {
            ...SECURITY_HEADERS,
            'Cache-Control': 'no-store, max-age=0',
          },
        },
      );
    }
    if (url.pathname === '/api/config' || url.pathname === '/api/config/') {
      return handleConfigRequest(request, env);
    }
    if (url.pathname === '/api/salary-history' || url.pathname === '/api/salary-history/') {
      return handleSalaryHistoryRequest(request, env);
    }
    if (url.pathname.startsWith('/api/')) {
      return Response.json(
        { error: 'Not Found' },
        {
          status: 404,
          headers: {
            ...SECURITY_HEADERS,
            'Cache-Control': 'no-store, max-age=0',
          },
        },
      );
    }
    return env.ASSETS.fetch(request);
  },
};
