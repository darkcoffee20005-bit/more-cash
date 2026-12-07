// محوّل HTTP: يحوّل طلبات Node إلى app.handle، ويخدم الواجهة (public/) والوحدات المشتركة (shared/).
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.woff2': 'font/woff2',
};
const MAX_BODY = 256 * 1024;
const MAX_SCAN_BODY = 4 * 1024 * 1024; // صورة فاتورة مضغوطة (Vercel يقبل حتى 4.5 م.ب)
const COOKIE = 'mc_session';
const DEVICE_COOKIE = 'mc_device';
const PLATFORM_COOKIE = 'mc_platform';
const DEVICE_DAYS = 90;

// أنواع نصية تُضغط (الصور webp/png مضغوطة أصلاً)
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.svg', '.json', '.webmanifest']);
// الملفات الثابتة بالذاكرة: تُقرأ وتُضغط مرة لكل نسخة (حجم + وقت تعديل)، ثم ETag يجعل إعادة الفتح 304 بلا جسم
const STATIC_CACHE_MAX = 400;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'microphone=(), geolocation=()', // الكاميرا مسموحة: تصوير فواتير المشتريات
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
};

function readCookie(header, name) {
  for (const part of String(header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

async function readBody(req, limit = MAX_BODY) {
  // Vercel يوفّر req.body محللاً مسبقاً؛ خادم Node العادي يقرأ التدفق
  if ('body' in req && req.body !== undefined) {
    let parsed;
    try { parsed = req.body; } catch { throw Object.assign(new Error('bad json'), { status: 400 }); }
    if (typeof parsed === 'string') { try { parsed = parsed ? JSON.parse(parsed) : {}; } catch { throw Object.assign(new Error('bad json'), { status: 400 }); } }
    if (JSON.stringify(parsed ?? {}).length > limit) throw Object.assign(new Error('too large'), { status: 413 });
    return parsed ?? {};
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('too large'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('bad json'), { status: 400 }); }
}


/** معالجة طلب /api/* — مشتركة بين خادم Node ودالة Vercel */
export async function handleApiRequest(app, req, res, { secureCookie = false, trustProxy = false, log = console } = {}) {
  const url = new URL(req.url, 'http://local');
  const send = (status, type, body, headers = {}) => { res.writeHead(status, { ...SECURITY_HEADERS, ...(secureCookie ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}), 'Content-Type': type, ...headers }); res.end(body); };
  try {
      // حماية CSRF: الطلبات المغيِّرة تتطلب ترويسة مخصصة (لا ترسلها النماذج العابرة للمواقع) و JSON
      if (req.method !== 'GET') {
        if (req.headers['x-requested-with'] !== 'morecash') return send(403, 'application/json', JSON.stringify({ error: 'CSRF' }));
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(415, 'application/json', JSON.stringify({ error: 'JSON_REQUIRED' }));
      }
      const body = req.method === 'GET' ? {} : await readBody(req, /\/(inventory\/scan|menu\/scan|menu-scan)$/.test(url.pathname) ? MAX_SCAN_BODY : MAX_BODY);
      const ip = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress : req.socket.remoteAddress;
      const result = await app.handle({
        method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body,
        token: readCookie(req.headers.cookie, COOKIE), deviceToken: readCookie(req.headers.cookie, DEVICE_COOKIE), platformToken: readCookie(req.headers.cookie, PLATFORM_COOKIE), ip,
      });
      const headers = { 'Cache-Control': 'no-store' };
      // Lax لا Strict: Safari لا يرسل كوكي Strict إن فُتح الموقع من رابط في تطبيق آخر (حتى بعد التحديث)،
      // فيظهر الجهاز كأنه غير مربوط. الحماية من CSRF قائمة بترويسة X-Requested-With و JSON أعلاه.
      const attrs = `Path=/; HttpOnly; SameSite=Lax${secureCookie ? '; Secure' : ''}`;
      const cookies = [];
      if (result.setToken !== undefined) {
        cookies.push(result.setToken ? `${COOKIE}=${result.setToken}; ${attrs}; Max-Age=${12 * 3600}` : `${COOKIE}=; ${attrs}; Max-Age=0`);
      }
      if (result.setDevice !== undefined) {
        cookies.push(result.setDevice ? `${DEVICE_COOKIE}=${result.setDevice}; ${attrs}; Max-Age=${DEVICE_DAYS * 86400}` : `${DEVICE_COOKIE}=; ${attrs}; Max-Age=0`);
      }
      if (result.setPlatform !== undefined) {
        // جلسة لوحة المزوّد: قصيرة ومحصورة بمسار /api/platform
        const pattrs = `Path=/api/platform; HttpOnly; SameSite=Strict${secureCookie ? '; Secure' : ''}`;
        cookies.push(result.setPlatform ? `${PLATFORM_COOKIE}=${result.setPlatform}; ${pattrs}; Max-Age=${4 * 3600}` : `${PLATFORM_COOKIE}=; ${pattrs}; Max-Age=0`);
      }
      if (cookies.length) headers['Set-Cookie'] = cookies;
      // ملف بدل JSON (أيقونة المقهى ودليل تطبيقه، 2026-12-07): { raw: { type, body, maxAge } }
      if (result.raw) return send(result.status, result.raw.type, result.raw.body, { 'Cache-Control': `public, max-age=${result.raw.maxAge ?? 3600}` });
      return send(result.status, 'application/json; charset=utf-8', JSON.stringify(result.body), headers);
  } catch (e) {
    if (!e.status) log.error?.(e);
    return send(e.status ?? 500, 'application/json; charset=utf-8', JSON.stringify({ error: e.status === 413 ? 'TOO_LARGE' : e.status === 400 ? 'BAD_JSON' : 'INTERNAL' }));
  }
}

export function createHttpServer(app, { publicDir, sharedDir, secureCookie = false, trustProxy = false, log = console, health = null }) {
  // خلف HTTPS (Render): المتصفح لا يفتح الموقع بعدها إلا مشفّراً
  const hsts = secureCookie ? { 'Strict-Transport-Security': 'max-age=31536000' } : {};
  const roots = { '/shared/': resolve(sharedDir), '/': resolve(publicDir) };

  const files = new Map(); // المسار → {key, etag, raw, gz, br}

  async function loadFile(file, s) {
    const key = `${s.size}:${s.mtimeMs}`;
    const hit = files.get(file);
    if (hit && hit.key === key) return hit;
    const raw = await readFile(file);
    const entry = { key, raw, etag: `"${createHash('sha1').update(raw).digest('base64url').slice(0, 22)}"`, gz: null, br: null };
    if (COMPRESSIBLE.has(extname(file)) && raw.length > 1024) {
      entry.br = brotliCompressSync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } });
      entry.gz = gzipSync(raw, { level: 9 });
    }
    if (files.size >= STATIC_CACHE_MAX) files.delete(files.keys().next().value);
    files.set(file, entry);
    return entry;
  }

  async function serveStatic(req, res, urlPath) {
    const prefix = urlPath.startsWith('/shared/') ? '/shared/' : '/';
    const root = roots[prefix];
    let rel;
    try { rel = normalize(decodeURIComponent(urlPath.slice(prefix.length) || 'index.html')); } catch { return send(res, 400, 'text/plain; charset=utf-8', 'طلب غير صالح'); }
    const file = resolve(join(root, rel));
    if (file !== root && !file.startsWith(root + sep)) return send(res, 403, 'text/plain; charset=utf-8', 'ممنوع');
    try {
      let target = file;
      let s = await stat(target);
      if (s.isDirectory()) { target = join(file, 'index.html'); s = await stat(target); }
      const entry = await loadFile(target, s);
      const ext = extname(target);
      const type = TYPES[ext] ?? 'application/octet-stream';
      // النسخة التجريبية demo.html ملف واحد بسكربت مضمّن: يُسمح لها وحدها بـ unsafe-inline (كما في vercel.json)
      const demo = target.endsWith('demo.html') ? { 'Content-Security-Policy': SECURITY_HEADERS['Content-Security-Policy'].replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") } : {};
      // الصور تتغير نادراً: يوم كامل بلا سؤال. الباقي (html/js/css) يُسأل عنه كل مرة لكن الجواب 304 صغير إن لم يتغير
      const cache = urlPath.startsWith('/img/') || ext === '.woff2' ? 'public, max-age=86400' : 'no-cache';
      const headers = { 'Cache-Control': cache, ETag: entry.etag, Vary: 'Accept-Encoding', ...demo };
      if (req.headers['if-none-match'] === entry.etag) {
        res.writeHead(304, { ...SECURITY_HEADERS, ...hsts, ...headers });
        return res.end();
      }
      const accept = String(req.headers['accept-encoding'] ?? '');
      let body = entry.raw;
      if (entry.br && /\bbr\b/.test(accept)) { body = entry.br; headers['Content-Encoding'] = 'br'; }
      else if (entry.gz && /\bgzip\b/.test(accept)) { body = entry.gz; headers['Content-Encoding'] = 'gzip'; }
      headers['Content-Length'] = body.length;
      if (req.method === 'HEAD') { res.writeHead(200, { ...SECURITY_HEADERS, ...hsts, 'Content-Type': type, ...headers }); return res.end(); }
      return send(res, 200, type, body, headers);
    } catch {
      // تطبيق صفحة واحدة: أي مسار غير موجود يعيد index.html
      if (!extname(rel)) return serveStatic(req, res, '/index.html');
      return send(res, 404, 'text/plain; charset=utf-8', 'غير موجود');
    }
  }

  function send(res, status, type, body, headers = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, ...hsts, 'Content-Type': type, ...headers });
    res.end(body);
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      // فحص الحالة (للمراقبة ولمنصة الاستضافة): بلا أسرار
      if (health && req.method === 'GET' && url.pathname === '/api/health') {
        let body;
        try { body = await health(); } catch (e) { body = { ok: false, db: 'unavailable' }; log.error?.(e); }
        return send(res, 200, 'application/json; charset=utf-8', JSON.stringify(body), { 'Cache-Control': 'no-store' });
      }
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', '');
        return await serveStatic(req, res, url.pathname);
      }
      return await handleApiRequest(app, req, res, { secureCookie, trustProxy, log });
    } catch (e) {
      if (!e.status) log.error?.(e);
      return send(res, e.status ?? 500, 'application/json; charset=utf-8', JSON.stringify({ error: e.status === 413 ? 'TOO_LARGE' : e.status === 400 ? 'BAD_JSON' : 'INTERNAL' }));
    }
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  return server;
}
