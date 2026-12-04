import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import worker, { handleConfigRequest } from '../worker/index.js';

describe('tinh-luong Cloudflare Worker', () => {
  it('GET /api/config returns runtime config JSON for allowed origin with security and CORS headers', async () => {
    const req = new Request('https://tinh-luong.yundev.space/api/config', {
      method: 'GET',
      headers: { Origin: 'https://tinh-luong.yundev.space' },
    });
    const res = handleConfigRequest(req, {
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_ANON_KEY: 'anon-123',
      TURNSTILE_SITE_KEY: 'ts-456',
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://tinh-luong.yundev.space');
    assert.equal(res.headers.get('vary'), 'Origin');
    assert.equal(res.headers.get('cache-control'), 'no-store, max-age=0');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(
      res.headers.get('strict-transport-security'),
      'max-age=31536000; includeSubDomains; preload',
    );

    const body = await res.json();
    assert.deepEqual(body, {
      supabaseUrl: 'https://proj.supabase.co',
      supabaseAnonKey: 'anon-123',
      turnstileSiteKey: 'ts-456',
    });
  });

  it('GET /api/config falls back to https://yundev.space for disallowed origins and supports VITE_ env fallbacks', async () => {
    const req = new Request('https://tinh-luong.yundev.space/api/config', {
      method: 'GET',
      headers: { Origin: 'https://evil.example.com' },
    });
    const res = handleConfigRequest(req, {
      VITE_SUPABASE_URL: 'https://vite.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'vite-anon',
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://yundev.space');
    assert.deepEqual(await res.json(), {
      supabaseUrl: 'https://vite.supabase.co',
      supabaseAnonKey: 'vite-anon',
      turnstileSiteKey: '',
    });
  });

  it('OPTIONS /api/config returns 200 with CORS preflight headers', () => {
    const req = new Request('https://tinh-luong.yundev.space/api/config', {
      method: 'OPTIONS',
      headers: { Origin: 'https://www.yundev.space' },
    });
    const res = handleConfigRequest(req, {});
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://www.yundev.space');
    assert.equal(res.headers.get('access-control-allow-methods'), 'GET, OPTIONS');
  });

  it('POST /api/config returns 405 Method Not Allowed', async () => {
    const req = new Request('https://tinh-luong.yundev.space/api/config', {
      method: 'POST',
    });
    const res = await worker.fetch(req, { ASSETS: { fetch: async () => new Response('asset') } });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET, OPTIONS');
  });

  it('non-API routes delegate to env.ASSETS.fetch', async () => {
    let called = false;
    const req = new Request('https://tinh-luong.yundev.space/index.html');
    const res = await worker.fetch(req, {
      ASSETS: {
        fetch: async (r) => {
          called = true;
          return new Response(`asset:${new URL(r.url).pathname}`, { status: 200 });
        },
      },
    });
    assert.equal(called, true);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'asset:/index.html');
  });
});
