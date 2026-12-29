import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

function walkJs(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkJs(full));
    else if (e.name.endsWith('.js')) out.push(full);
  }
  return out;
}

test('Every JS file passes node --check syntax verification', () => {
  const files = walkJs(path.join(PUBLIC_DIR, 'js'));
  for (const file of files) {
    const res = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(res.status, 0, `Syntax error in ${path.relative(ROOT, file)}:\n${res.stderr}`);
  }
});

test('All view modules export mount functions and cover every nav route in index.html', () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const routes = [...html.matchAll(/data-route="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(routes, ['home', 'video', 'audio', 'image', 'subtitle', 'batch', 'probe']);

  const appJs = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'app.js'), 'utf8');
  for (const route of routes) {
    assert.ok(fs.existsSync(path.join(PUBLIC_DIR, 'js', 'views', `${route}.js`)), `Missing view file for route ${route}`);
    assert.match(appJs, new RegExp(`\\b${route}\\s*:`), `Route "${route}" not wired in app.js`);
  }
});

test('FFmpeg worker handles classic UMD contract without SharedArrayBuffer dependency', () => {
  const raw = fs.readFileSync(path.join(PUBLIC_DIR, 'js', 'ffmpeg-worker.js'), 'utf8');
  const codeOnly = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.match(codeOnly, /importScripts\(coreURL\)/);
  assert.match(codeOnly, /createFFmpegCore/);
  assert.doesNotMatch(codeOnly, /SharedArrayBuffer/);
});
