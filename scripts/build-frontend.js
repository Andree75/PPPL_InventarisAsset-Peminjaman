import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const source = 'apps/web-ele/dist';
const pages = 'frontend/dist/pages';
const privatePages = 'frontend/dist/private';
const adminHtml = join(source, 'admin.html');

const assetsHtml = join(source, 'assets.html');

assert(existsSync(adminHtml), 'Build frontend tidak menghasilkan admin.html');
const admin = readFileSync(adminHtml, 'utf8');
assert(!/admin\.js|password_hash|CampusAsset!2026/.test(admin), 'Shell admin mengandung data sensitif');
assert(existsSync(assetsHtml), 'Build frontend tidak menghasilkan assets.html');

rmSync('frontend/dist', { recursive: true, force: true });
mkdirSync(pages, { recursive: true });
mkdirSync(privatePages, { recursive: true });

for (const entry of readdirSync(source)) {
  if (entry === 'admin.html') continue;
  renameSync(join(source, entry), join(pages, entry));
}
renameSync(adminHtml, join(privatePages, 'admin.html'));
cpSync('LICENSE', join(privatePages, 'VBEN-LICENSE'));
rmSync(source, { recursive: true, force: true });
console.log('Frontend dibangun: halaman publik di frontend/dist/pages, shell admin di frontend/dist/private.');
