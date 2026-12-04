// خدمة الملفات الثابتة: الضغط، ETag/304، وقائمة modulepreload محدّثة.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHttpServer } from '../server/http.js';
import { withPreload } from '../scripts/preload.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('index.html يحمل قائمة modulepreload محدّثة (node scripts/preload.mjs)', () => {
  const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
  assert.equal(withPreload(html), html);
});

test('الملفات الثابتة مضغوطة ومعها ETag، وإعادة الطلب 304', async () => {
  const server = createHttpServer({ handle: async () => ({ status: 200, body: {} }) }, { publicDir: join(ROOT, 'public'), sharedDir: join(ROOT, 'shared'), secureCookie: true, log: { error() {} } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const raw = readFileSync(join(ROOT, 'public', 'js', 'views', 'admin.js'));
    const a = await fetch(`${base}/js/views/admin.js`, { headers: { 'accept-encoding': 'br' } });
    assert.equal(a.status, 200);
    assert.equal(a.headers.get('content-encoding'), 'br');
    assert.ok(Number(a.headers.get('content-length')) < raw.length / 3);
    assert.equal(await a.text(), raw.toString('utf8'));
    assert.ok(a.headers.get('strict-transport-security'));
    const etag = a.headers.get('etag');
    assert.ok(etag);
    const b = await fetch(`${base}/js/views/admin.js`, { headers: { 'if-none-match': etag } });
    assert.equal(b.status, 304);
    const img = await fetch(`${base}/img/items/latte.webp`);
    assert.match(img.headers.get('cache-control'), /max-age=86400/);
    assert.equal(img.headers.get('content-encoding'), null);
    assert.equal((await fetch(`${base}/%E0%A4%A`)).status, 400);
    assert.equal((await fetch(`${base}/../package.json`)).status !== 200 || !(await fetch(`${base}/../package.json`).then((r) => r.text())).includes('"dependencies"'), true);
  } finally { server.close(); }
});
