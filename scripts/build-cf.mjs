import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OUTPUT_ROOT = path.join(ROOT, '.cloudflare', 'output');
const V1_DIR = path.join(OUTPUT_ROOT, 'v1');
const WORKER_DIR = path.join(V1_DIR, 'workers', 'default');
const BUNDLE_DIR = path.join(WORKER_DIR, 'bundle');
const ASSETS_DIR = path.join(WORKER_DIR, 'assets');

const PUBLIC_FILES = [
  'index.html',
  'app.js',
  'style.css',
  'tax-rules.js',
  'env.js',
  'favicon.ico',
  'favicon.svg',
  'apple-touch-icon.png',
  'vendor/yun-header.js',
  'vendor/yun-theme-init.js',
];

const HEADERS_CONTENT = `/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  X-XSS-Protection: 1; mode=block
  Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
  Referrer-Policy: strict-origin-when-cross-origin
  Content-Security-Policy: default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://*.googleusercontent.com https://*.supabase.co https://avatars.yundev.space; frame-src https://challenges.cloudflare.com; connect-src 'self' https://*.supabase.co https://www.yundev.space https://challenges.cloudflare.com https://cdn.jsdelivr.net https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests
`;

fs.rmSync(OUTPUT_ROOT, { recursive: true, force: true });
fs.mkdirSync(BUNDLE_DIR, { recursive: true });
fs.mkdirSync(ASSETS_DIR, { recursive: true });

fs.writeFileSync(
  path.join(V1_DIR, 'config.json'),
  JSON.stringify({
    producer: { name: 'tinh-luong-build', version: '1.0.0' },
    buildContext: { isPreview: false },
  }) + '\n',
  'utf8',
);

fs.writeFileSync(
  path.join(WORKER_DIR, 'worker.config.json'),
  JSON.stringify({
    name: 'yundev-tinh-luong',
    compatibilityDate: '2026-12-04',
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: 'none',
      runWorkerFirst: ['/api/*'],
    },
    env: {
      ASSETS: { type: 'assets' },
      DB: { type: 'd1', id: '9979dac0-442e-45b6-805d-4cc90416ce16', name: 'yundev-db' },
      RL_API: { type: 'rate-limit', namespace: '1003', simple: { limit: 60, period: 60 } },
    },
    manifest: {
      type: 'complete',
      mainModule: 'index.js',
      modules: {
        'index.js': { type: 'esm' },
      },
    },
  }) + '\n',
  'utf8',
);

fs.copyFileSync(path.join(ROOT, 'worker', 'index.js'), path.join(BUNDLE_DIR, 'index.js'));

for (const rel of PUBLIC_FILES) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing required static asset: ${rel}`);
  }
  const dst = path.join(ASSETS_DIR, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

fs.writeFileSync(path.join(ASSETS_DIR, '_headers'), HEADERS_CONTENT, 'utf8');

console.log(`PASS build:cf — wrote ${PUBLIC_FILES.length} static assets + worker bundle to .cloudflare/output/v1`);
