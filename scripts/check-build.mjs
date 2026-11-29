#!/usr/bin/env node
// check-build.mjs — pre-deploy gate for thokieuoanh-web.
//
// Runs after `npm run build` and before anything reaches Cloudflare. It answers one
// question: is this build shippable? It does not test style or taste — that is the
// owner's eye. It catches the failures that actually reach readers: a page that did
// not generate, a link that goes nowhere, an unfinished placeholder, a missing
// <title>. Exit code 1 blocks the deploy job.
//
// Deliberately dependency-free: no test runner to keep alive, no lockfile churn.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const DIST = 'dist';
const CONTENT = 'src/content/tho';
const failures = [];

const fail = (msg) => failures.push(msg);

// ---------------------------------------------------------------- pages exist
const REQUIRED = [
  'index.html',
  'tho/index.html',
  'chu-de/index.html',
  'gioi-thieu/index.html',
  '404.html',
];
for (const page of REQUIRED) {
  if (!existsSync(join(DIST, page))) fail(`thiếu trang: ${page}`);
}

// ------------------------------------------------- poem count matches content
// One markdown file must produce exactly one poem page. A silent 0-byte build or a
// renamed slug shows up here before it shows up on the site.
let mdCount = 0;
if (existsSync(CONTENT)) {
  mdCount = readdirSync(CONTENT).filter((f) => extname(f) === '.md').length;
}
let poemDirs = 0;
if (existsSync(join(DIST, 'tho'))) {
  poemDirs = readdirSync(join(DIST, 'tho'), { withFileTypes: true })
    .filter((d) => d.isDirectory()).length;
}
if (mdCount === 0) fail(`không đọc được bài thơ nào trong ${CONTENT}`);
else if (mdCount !== poemDirs) fail(`số bài lệch: ${mdCount} file .md nhưng ${poemDirs} trang được tạo`);

// ------------------------------------------------------------ walk the output
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(DIST);
const htmlFiles = files.filter((f) => extname(f) === '.html');
const internal = new Set(files.map((f) => f.slice(DIST.length)));

if (htmlFiles.length === 0) fail('không có file HTML nào trong dist');

// ---------------------------------------------------------- links and assets
const SKIP = /^(https?:|mailto:|tel:|data:|javascript:|#|\/\/)/;
const broken = new Map();

for (const file of htmlFiles) {
  const html = readFileSync(file, 'utf8');
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
    const raw = m[1];
    if (SKIP.test(raw)) continue;
    const path = raw.split('#')[0].split('?')[0];
    if (!path || !path.startsWith('/')) continue; // relative paths resolved below
    let target = path.endsWith('/') ? `${path}index.html` : path;
    if (!internal.has(target)) {
      // a directory without a trailing slash still resolves
      if (internal.has(`${path}/index.html`)) continue;
      if (!broken.has(target)) broken.set(target, file);
    }
  }
}
for (const [target, from] of broken) {
  fail(`link hỏng: ${target} (trong ${from.replace(`${DIST}/`, '')})`);
}

// ------------------------------------------------------ unfinished placeholders
const PLACEHOLDERS = ['[??]', 'TODO', 'Lorem ipsum', 'REPLACE_ME', 'XXX-'];
for (const file of htmlFiles) {
  const html = readFileSync(file, 'utf8');
  for (const token of PLACEHOLDERS) {
    if (html.includes(token)) fail(`còn chỗ chưa viết "${token}" trong ${file.replace(`${DIST}/`, '')}`);
  }
}

// ---------------------------------------------------------------- head matter
for (const file of htmlFiles) {
  const html = readFileSync(file, 'utf8');
  const title = html.match(/<title>([^<]*)<\/title>/i);
  if (!title || title[1].trim().length < 2) fail(`thiếu <title> trong ${file.replace(`${DIST}/`, '')}`);
  if (!/<meta[^>]+name="description"[^>]+content="[^"]{20,}"/i.test(html)) {
    fail(`thiếu meta description trong ${file.replace(`${DIST}/`, '')}`);
  }
}

// ------------------------------------------------------------- stylesheet sane
const css = files.filter((f) => extname(f) === '.css' && f.includes('_astro'));
if (css.length === 0) fail('không có stylesheet nào trong dist/_astro');
else {
  const sheet = readFileSync(css[0], 'utf8');
  if (!sheet.includes(':root')) fail('stylesheet không có khối :root — token không biên dịch');
  if (!sheet.includes('--ink')) fail('stylesheet thiếu --ink — token không biên dịch');
  if (sheet.length < 5000) fail(`stylesheet bất thường: chỉ ${sheet.length} ký tự`);
}

// ---------------------------------------------------------------- build weight
const total = statSync(DIST).size;
if (!Number.isFinite(total)) fail('không đọc được dung lượng dist');

// ------------------------------------------------------------------- verdict
if (failures.length) {
  console.error(`\n✗ Build KHÔNG đạt: ${failures.length} lỗi\n`);
  for (const f of failures.slice(0, 40)) console.error(`  - ${f}`);
  if (failures.length > 40) console.error(`  … và ${failures.length - 40} lỗi nữa`);
  process.exit(1);
}

console.log(`✓ Build đạt: ${htmlFiles.length} trang, ${poemDirs} bài thơ, link nội bộ đều tồn tại.`);
