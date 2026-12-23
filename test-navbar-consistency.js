'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');

const pages = ['dashboard.html', 'sesi.html', 'rekap.html', 'peserta.html', 'log.html', 'pengaturan.html'];
const navLinks = [
  '/dashboard.html',
  '/rekap.html',
  '/peserta.html',
  '/log.html',
  '/pengaturan.html'
];

for (const page of pages) {
  const html = fs.readFileSync('public/' + page, 'utf8');
  const header = html.match(/<header class="top">[\s\S]*?<\/header>/)?.[0] || '';
  assert.ok(header, `${page}: shared header missing`);
  const classCount = name => (header.match(new RegExp(`class="[^"]*\\b${name}\\b[^"]*"`, 'g')) || []).length;
  assert.equal(classCount('top-brand'), 2, `${page}: shared mobile/desktop brand pair`);
  assert.equal(classCount('top-d'), 1, `${page}: desktop header count`);
  assert.equal(classCount('top-account'), 2, `${page}: mobile/desktop accounts`);
  assert.equal(classCount('nav-m'), 1, `${page}: mobile nav missing`);
  assert.equal((header.match(/aria-label="Navigasi dosen"/g) || []).length, 2, `${page}: lecturer nav missing on desktop/mobile`);
  assert.ok(header.includes('href="/dashboard.html#sesi-berjalan"') || header.includes('href="/sesi.html"'), `${page}: missing session navigation`);
  for (const href of navLinks) assert.match(header, new RegExp(`href="${href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`), `${page}: missing nav link ${href}`);
  assert.match(header, /class="ava top-avatar(?: [^"]*)?"/, `${page}: shared avatar class missing`);
  assert.equal(classCount('top-name'), 1, `${page}: desktop account name missing`);
  assert.match(header, /class="btn top-logout"/, `${page}: shared logout class missing`);
}

const ui = fs.readFileSync('public/ui.css', 'utf8');
assert.match(ui, /--page-bg:#fff(?:;|\s)/, 'outer page background must be white');
const shell = fs.readFileSync('public/shell.css', 'utf8');
const app = fs.readFileSync('public/app.css', 'utf8');
assert.match(shell, /\.top\{[^}]*min-height:64px/, 'shared navbar height missing');
assert.match(app, /\.nav a\{[^}]*min-height:40px[^}]*padding:8px 14px[^}]*white-space:nowrap[^}]*flex:none/, 'desktop nav links must share one-row geometry and padding');
assert.match(app, /\.nav a\.on\{[^}]*background:var\(--nav-pill\);color:#fff\}/, 'active nav state must preserve shared link geometry');
assert.match(shell, /\.frame\.wide \.top\{[^}]*flex-direction:column/, 'mobile header must stack the brand/account row and navigation');
assert.match(shell, /\.frame\.wide \.nav-m \.btn\{[^}]*min-height:44px/, 'mobile navigation targets must meet the 44px touch-height minimum');
assert.match(shell, /\.top-account\{/, 'shared account styling missing');
  assert.match(shell, /\.nav-m\{[^}]*width:100%/, 'shared mobile nav styling missing');
  assert.match(shell, /\.session-mobile-context\{/, 'session-only context row must be scoped');

console.log('Tes konsistensi navbar dan background lulus.');
