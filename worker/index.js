const ALLOWED_ORIGINS = new Set([
  'https://yundev.space',
  'https://www.yundev.space',
  'https://tinh-luong.yundev.space',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const DEFAULT_ALLOWED_ORIGIN = 'https://yundev.space';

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/config' || url.pathname === '/api/config/') {
      return handleConfigRequest(request, env);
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
