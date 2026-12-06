import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import worker, { handleConfigRequest } from '../worker/index.js';

const JWT_SECRET = 'test-tinh-luong-jwt-secret-min-32-chars!!';

function createD1Adapter(sqliteDb) {
  function makeStatement(sql, boundParams = []) {
    return {
      bind(...params) {
        return makeStatement(sql, params);
      },
      async first() {
        const row = sqliteDb.prepare(sql).get(...boundParams);
        return row === undefined ? null : row;
      },
      async all() {
        const results = sqliteDb.prepare(sql).all(...boundParams);
        return { results, success: true };
      },
      async run() {
        const info = sqliteDb.prepare(sql).run(...boundParams);
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }
  return {
    prepare(sql) {
      return makeStatement(sql);
    },
  };
}

function signHs256Jwt(payload, secret = JWT_SECRET) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${header}.${body}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${sig}`;
}

function setupSalaryDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE);
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      auth_time INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    );
    CREATE TABLE salary_history (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      mode TEXT NOT NULL CHECK (mode IN ('gross-to-net', 'net-to-gross', 'unknown')),
      input_salary REAL NOT NULL CHECK (input_salary >= 0),
      gross_salary REAL NOT NULL CHECK (gross_salary >= 0),
      net_salary REAL NOT NULL CHECK (net_salary >= 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return sqlite;
}

function seedUserToken(sqlite, userId, email) {
  const sid = crypto.randomUUID();
  const nowSec = Math.floor(Date.now() / 1000);
  sqlite.prepare('INSERT INTO users (id, email) VALUES (?1, ?2)').run(userId, email);
  sqlite
    .prepare('INSERT INTO sessions (id, user_id, auth_time, expires_at, revoked_at) VALUES (?1, ?2, ?3, ?4, NULL)')
    .run(sid, userId, nowSec, nowSec + 3600);
  return signHs256Jwt({ sub: userId, email, sid, iat: nowSec, exp: nowSec + 3600 });
}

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

  it('GET /api/health reports D1 and RL_API bindings', async () => {
    const sqlite = setupSalaryDb();
    try {
      const res = await worker.fetch(new Request('https://tinh-luong.yundev.space/api/health'), {
        DB: createD1Adapter(sqlite),
        RL_API: { async limit() { return { success: true }; } },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        ok: true,
        runtime: 'cloudflare-workers',
        bindings: { d1: true, rate_limit: true },
      });
    } finally {
      sqlite.close();
    }
  });

  it('/api/salary-history supports anonymous + authenticated POST, validation, rate limit, and IDOR isolation on GET', async () => {
    const sqlite = setupSalaryDb();
    try {
      const tokenA = seedUserToken(sqlite, 'user-a', 'a@yundev.space');
      const tokenB = seedUserToken(sqlite, 'user-b', 'b@yundev.space');
      let allowRateLimit = true;
      const env = {
        DB: createD1Adapter(sqlite),
        AUTH_JWT_SECRET: JWT_SECRET,
        RL_API: { async limit() { return { success: allowRateLimit }; } },
      };

      // Anonymous GET is rejected 401
      const anonGet = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history'),
        env,
      );
      assert.equal(anonGet.status, 401);

      // Disallowed Origin on POST -> 403
      const badOriginPost = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history', {
          method: 'POST',
          headers: { Origin: 'https://evil.example.com', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'gross-to-net',
            input_salary: 30000000,
            gross_salary: 30000000,
            net_salary: 25000000,
          }),
        }),
        env,
      );
      assert.equal(badOriginPost.status, 403);

      // Invalid payload -> 400
      const invalidPost = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history', {
          method: 'POST',
          headers: { Origin: 'https://tinh-luong.yundev.space', 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'invalid', input_salary: -5, gross_salary: 0, net_salary: 0 }),
        }),
        env,
      );
      assert.equal(invalidPost.status, 400);

      // Anonymous valid POST -> 201 with user_id = NULL
      const anonPost = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history', {
          method: 'POST',
          headers: { Origin: 'https://tinh-luong.yundev.space', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'gross-to-net',
            input_salary: 20000000,
            gross_salary: 20000000,
            net_salary: 17800000,
          }),
        }),
        env,
      );
      assert.equal(anonPost.status, 201);

      // Authenticated POST by User A -> 201 with user_id = user-a
      const authPostA = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history', {
          method: 'POST',
          headers: {
            Origin: 'https://tinh-luong.yundev.space',
            'Content-Type': 'application/json',
            Cookie: `sb_access=${tokenA}`,
          },
          body: JSON.stringify({
            mode: 'net-to-gross',
            input_salary: 35000000,
            gross_salary: 41000000,
            net_salary: 35000000,
          }),
        }),
        env,
      );
      assert.equal(authPostA.status, 201);

      // User A sees own item; User B sees empty list (IDOR isolation)
      const getA = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history', {
          headers: { Cookie: `sb_access=${tokenA}` },
        }),
        env,
      );
      assert.equal(getA.status, 200);
      const bodyA = await getA.json();
      assert.equal(bodyA.items.length, 1);
      assert.equal(bodyA.items[0].gross_salary, 41000000);

      const getB = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history', {
          headers: { Cookie: `sb_access=${tokenB}` },
        }),
        env,
      );
      assert.equal(getB.status, 200);
      assert.equal((await getB.json()).items.length, 0);

      // Rate limit 429 check
      allowRateLimit = false;
      const rlPost = await worker.fetch(
        new Request('https://tinh-luong.yundev.space/api/salary-history', {
          method: 'POST',
          headers: { Origin: 'https://tinh-luong.yundev.space', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'gross-to-net',
            input_salary: 15000000,
            gross_salary: 15000000,
            net_salary: 13500000,
          }),
        }),
        env,
      );
      assert.equal(rlPost.status, 429);
    } finally {
      sqlite.close();
    }
  });
});
