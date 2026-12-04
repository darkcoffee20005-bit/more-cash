// يكتب قائمة <link rel="modulepreload"> في public/index.html لكل وحدة يصل إليها main.js.
// بدونها يكتشف المتصفح الوحدات طبقة بعد طبقة (main ← app ← views ← shared) فيتأخر الفتح على الشبكات البطيئة.
// التشغيل: node scripts/preload.mjs  (والاختبار tests/static.test.mjs يتحقق أن القائمة محدّثة)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const START = '<!-- modulepreload:start -->';
const END = '<!-- modulepreload:end -->';

/** كل الوحدات (مسارات URL) التي يستوردها main.js مباشرة أو بالتسلسل، بترتيب الاكتشاف */
export function moduleGraph() {
  const seen = new Set();
  const order = [];
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) visit(resolve(dirname(file), m[1]));
    order.push(file);
  };
  visit(join(PUBLIC, 'js', 'main.js'));
  return order.map((f) => {
    const rel = relative(ROOT, f).split('\\').join('/');
    return rel.startsWith('public/') ? `/${rel.slice('public/'.length)}` : `/${rel}`;
  });
}

export function preloadBlock() {
  // main.js يُحمَّل بوسم السكربت نفسه
  const links = moduleGraph().filter((u) => u !== '/js/main.js').map((u) => `  <link rel="modulepreload" href="${u}">`);
  return `${START}\n${links.join('\n')}\n  ${END}`;
}

export function withPreload(html) {
  const re = new RegExp(`${START}[\\s\\S]*?${END}`);
  if (re.test(html)) return html.replace(re, preloadBlock());
  return html.replace('<link rel="stylesheet" href="/css/app.css">', `<link rel="stylesheet" href="/css/app.css">\n  ${preloadBlock()}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = join(PUBLIC, 'index.html');
  const html = readFileSync(file, 'utf8');
  const next = withPreload(html);
  if (next !== html) writeFileSync(file, next);
  console.log(`modulepreload: ${moduleGraph().length - 1} وحدة`);
}
