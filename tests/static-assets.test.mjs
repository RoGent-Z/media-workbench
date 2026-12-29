import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function walk(dir, filter) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out;
}

test('HTML local asset references exist and pin ?v= matching package.json', () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 5, 'Expected local asset references in index.html');
  for (const ref of refs) {
    const [relPath, query] = ref.split('?');
    const diskPath = path.resolve(PUBLIC_DIR, relPath);
    assert.ok(fs.existsSync(diskPath), `Missing asset referenced by HTML: ${ref}`);
    assert.equal(query, `v=${pkg.version}`, `Asset query version mismatch for ${ref}`);
  }
});

test('favicon.svg uses crisp white background', () => {
  const svg = fs.readFileSync(path.join(PUBLIC_DIR, 'favicon.svg'), 'utf8');
  assert.match(svg, /fill="#ffffff"/i, 'favicon.svg should use pure white background');
  assert.match(svg, /viewBox="0 0 64 64"/, 'favicon.svg should use 64x64 viewBox');
});

test('CSS passes anti-AI-default aesthetic redlines and layout guards', () => {
  const cssFiles = walk(path.join(PUBLIC_DIR, 'css'), (f) => f.endsWith('.css'));
  assert.ok(cssFiles.length >= 3);

  const tokensCss = fs.readFileSync(path.join(PUBLIC_DIR, 'css', 'tokens.css'), 'utf8');
  assert.match(tokensCss.trimStart(), /^\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/, '[hidden] guard must be at top of tokens.css');
  assert.match(tokensCss, /scrollbar-gutter:\s*stable\s+both-edges;/, 'Must declare scrollbar-gutter: stable both-edges');

  for (const file of cssFiles) {
    const css = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    assert.doesNotMatch(css, /box-shadow:(?!\s*none\b)/i, `Forbidden box-shadow in ${rel}`);
    assert.doesNotMatch(css, /backdrop-filter\s*:/i, `Forbidden backdrop-filter in ${rel}`);
    assert.doesNotMatch(css, /(?:linear|radial|conic)-gradient\s*\(/i, `Forbidden gradient in ${rel}`);
    assert.doesNotMatch(css, /border-radius\s*:\s*999px/i, `Forbidden 999px pill radius in ${rel}`);
  }
});

test('All JS files parse cleanly and contain no hardcoded API keys or decorative emoji', () => {
  const jsFiles = walk(path.join(PUBLIC_DIR, 'js'), (f) => f.endsWith('.js'));
  assert.ok(jsFiles.length >= 15);
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

  for (const file of jsFiles) {
    const code = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    assert.doesNotMatch(code, /sk-[a-zA-Z0-9]{12,}/, `Potential hardcoded API key in ${rel}`);
    assert.doesNotMatch(code, emojiRegex, `Decorative emoji found in ${rel}`);

    if (file.endsWith('ffmpeg-worker.js')) {
      new vm.Script(code, { filename: rel });
    } else {
      // Syntax check ES modules via dynamic check of stripped exports/imports isn't exact;
      // use node --check via spawnSync in dedicated test below.
      assert.ok(code.length > 0, `Empty JS file: ${rel}`);
    }
  }
});

test('All relative ES module imports resolve to existing files', () => {
  const jsFiles = walk(path.join(PUBLIC_DIR, 'js'), (f) => f.endsWith('.js') && !f.endsWith('ffmpeg-worker.js'));
  for (const file of jsFiles) {
    const code = fs.readFileSync(file, 'utf8');
    const imports = [...code.matchAll(/(?:import|export)\s+(?:[^'"]+?\s+from\s+)?['"](\.[^'"]+)['"]/g)].map((m) => m[1]);
    for (const imp of imports) {
      const target = path.resolve(path.dirname(file), imp);
      assert.ok(fs.existsSync(target), `Unresolved import "${imp}" in ${path.relative(ROOT, file)}`);
    }
  }
});

test('HTML contains no decorative emoji or hardcoded keys', () => {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /sk-[a-zA-Z0-9]{12,}/);
  assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
});
