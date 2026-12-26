import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');

const HTML_FILES = ['index.html', 'privacy.html', 'terms.html', 'security.html', 'support.html'];
const ALL_DOCS_FILES = [...HTML_FILES, 'styles.css', 'site.js', 'favicon.svg'];

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function loadSiteCalc() {
  const sandbox = { module: { exports: {} }, exports: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(DOCS_DIR, 'site.js'), 'utf8'), sandbox, {
    filename: 'docs/site.js'
  });
  return sandbox.module.exports;
}

function inspectHtmlDocument(html, fileLabel) {
  assert.match(html, /^<!DOCTYPE html>/i, `${fileLabel}: missing <!DOCTYPE html>`);
  assert.match(html, /<html\b[^>]*\blang="en"/i, `${fileLabel}: missing <html lang="en">`);
  assert.match(html, /<meta\b[^>]*charset="UTF-8"/i, `${fileLabel}: missing UTF-8 charset meta`);
  assert.match(html, /<meta\b[^>]*name="viewport"/i, `${fileLabel}: missing viewport meta`);
  assert.match(html, /<title>[^<]+<\/title>/i, `${fileLabel}: missing <title>`);

  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '<script></script>')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '<style></style>');

  const stack = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*?)?\/?>/g;
  let match;
  while ((match = tagRegex.exec(cleaned)) !== null) {
    const full = match[0];
    const tag = match[1].toLowerCase();
    if (VOID_TAGS.has(tag) || full.endsWith('/>')) continue;
    if (full.startsWith('</')) {
      assert.ok(stack.length > 0, `${fileLabel}: unexpected closing tag </${tag}>`);
      const popped = stack.pop();
      assert.equal(popped, tag, `${fileLabel}: mismatched closing tag </${tag}>, expected </${popped}>`);
    } else {
      stack.push(tag);
    }
  }
  assert.deepEqual(stack, [], `${fileLabel}: unclosed HTML tags: ${stack.join(', ')}`);

  const h1Matches = cleaned.match(/<h1\b/gi) || [];
  assert.equal(h1Matches.length, 1, `${fileLabel}: expected exactly 1 <h1>, found ${h1Matches.length}`);

  const ids = new Set();
  const idRegex = /\bid="([^"]+)"/g;
  while ((match = idRegex.exec(cleaned)) !== null) {
    assert.ok(!ids.has(match[1]), `${fileLabel}: duplicate id="${match[1]}"`);
    ids.add(match[1]);
  }

  const refs = [];
  const refRegex = /\b(href|src)="([^"]+)"/g;
  while ((match = refRegex.exec(cleaned)) !== null) {
    refs.push({ attr: match[1], value: match[2] });
  }

  return { ids, refs };
}

function listFilesRecursive(dir, isRoot = true) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === '.git' || entry.name === 'node_modules' || (isRoot && entry.name === 'dist')) {
        continue;
      }
      results.push(...listFilesRecursive(path.join(dir, entry.name), false));
    } else {
      results.push(path.join(dir, entry.name));
    }
  }
  return results;
}

test('Required Atlassian Forge, OpenSSF, CI, scripts & GitHub Pages files exist cleanly', () => {
  const requiredFiles = [
    'LICENSE',
    'README.md',
    'SECURITY.md',
    'CONTRIBUTING.md',
    'CHANGELOG.md',
    '.gitignore',
    'manifest.yml',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vitest.config.ts',
    '.github/workflows/ci.yml',
    'scripts/verify-manifest.mjs',
    'src/index.ts',
    'static/icons/pulse-icon.svg',
    'static/ui/index.html',
    'static/ui/styles.css',
    'static/ui/app.js',
    'docs/.nojekyll',
    'docs/favicon.svg',
    'docs/index.html',
    'docs/privacy.html',
    'docs/terms.html',
    'docs/security.html',
    'docs/support.html',
    'docs/styles.css',
    'docs/site.js'
  ];

  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing required file: ${rel}`);
  }

  assert.equal(fs.statSync(path.join(DOCS_DIR, '.nojekyll')).size, 0, 'docs/.nojekyll must be 0 bytes');

  execFileSync(process.execPath, ['--check', path.join(DOCS_DIR, 'site.js')], { stdio: 'pipe' });
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'scripts/verify-manifest.mjs')], { stdio: 'pipe' });
});

test('All 5 docs/ HTML pages have balanced tags, zero broken links, and GitHub Pages subpath-safe ./ URLs', () => {
  const parsedByFile = new Map();

  for (const file of HTML_FILES) {
    const html = fs.readFileSync(path.join(DOCS_DIR, file), 'utf8');
    const parsed = inspectHtmlDocument(html, `docs/${file}`);
    assert.ok(parsed.ids.has('nav-toggle'), `docs/${file}: missing #nav-toggle`);
    assert.ok(parsed.ids.has('primary-nav'), `docs/${file}: missing #primary-nav`);
    parsedByFile.set(file, parsed);
  }

  const disallowedHosts = new Set([
    ['example', 'com'].join('.'),
    ['pulseapps', 'dev'].join('.'),
    ['yourstudio', 'com'].join('.'),
    ['buy', 'polar', 'sh'].join('.'),
    ['polar', 'sh'].join('.')
  ]);

  for (const [file, { ids, refs }] of parsedByFile.entries()) {
    let localLinksCount = 0;

    for (const { attr, value } of refs) {
      assert.ok(!value.startsWith('http://'), `docs/${file}: insecure http:// link ${value}`);
      assert.ok(!value.startsWith('javascript:'), `docs/${file}: forbidden javascript: link ${value}`);
      assert.ok(!value.startsWith('/'), `docs/${file}: root-absolute path breaks /jira-worklog-pulse/ subpath: ${attr}="${value}"`);

      if (value.startsWith('mailto:')) {
        assert.match(value, /^mailto:nguyennhanqng123@gmail\.com(\?.*)?$/, `docs/${file}: unexpected mailto ${value}`);
        continue;
      }

      if (value.startsWith('https://')) {
        const u = new URL(value);
        assert.ok(!disallowedHosts.has(u.hostname), `docs/${file}: unowned or disallowed host in ${attr}="${value}"`);
        continue;
      }

      if (value.startsWith('#')) {
        assert.ok(ids.has(value.slice(1)), `docs/${file}: broken in-page anchor ${value}`);
        continue;
      }

      assert.ok(value.startsWith('./'), `docs/${file}: local link must start with ./ (${attr}="${value}")`);
      localLinksCount += 1;

      const [targetWithDot, hash] = value.split('#');
      const targetRel = targetWithDot.slice(2);
      assert.ok(fs.existsSync(path.join(DOCS_DIR, targetRel)), `docs/${file}: broken local target ${value}`);
      if (hash && parsedByFile.has(targetRel)) {
        assert.ok(parsedByFile.get(targetRel).ids.has(hash), `docs/${file}: missing cross-page anchor ${value}`);
      }
    }

    assert.ok(localLinksCount >= 6, `docs/${file}: expected ./ local asset and trust-center links`);
  }
});

test('Zero raw HTML sinks, inline handlers/styles, external CDNs, trackers, or fake testimonials in docs/', () => {
  const siteJs = fs.readFileSync(path.join(DOCS_DIR, 'site.js'), 'utf8');
  const forbiddenSinks = [
    new RegExp('\\b' + ['inner', 'HTML'].join('') + '\\b', 'i'),
    new RegExp('\\b' + ['outer', 'HTML'].join('') + '\\b', 'i'),
    new RegExp('\\b' + ['insertAdjacent', 'HTML'].join('') + '\\s*\\(', 'i'),
    /\bdocument\.write\s*\(/i,
    /\beval\s*\(/,
    /\bnew\s+Function\s*\(/
  ];

  for (const sink of forbiddenSinks) {
    assert.doesNotMatch(siteJs, sink, `docs/site.js matched forbidden sink ${sink}`);
  }

  const forbiddenCdn = [
    /fonts\.googleapis\.com/i,
    /fonts\.gstatic\.com/i,
    /cdnjs\.cloudflare\.com/i,
    /cdn\.jsdelivr\.net/i,
    /unpkg\.com/i,
    /googletagmanager\.com/i,
    /google-analytics\.com/i,
    /connect\.facebook\.net/i,
    /plausible\.io/i
  ];

  for (const file of ALL_DOCS_FILES) {
    const content = fs.readFileSync(path.join(DOCS_DIR, file), 'utf8');
    for (const pat of forbiddenCdn) {
      assert.doesNotMatch(content, pat, `docs/${file}: matched external CDN/tracker ${pat}`);
    }
  }

  for (const file of HTML_FILES) {
    const html = fs.readFileSync(path.join(DOCS_DIR, file), 'utf8');
    assert.doesNotMatch(html, /\bon[a-z]+\s*=/i, `docs/${file}: inline event handler forbidden`);
    assert.doesNotMatch(html, /\bstyle\s*=/i, `docs/${file}: inline style attribute forbidden`);
    assert.doesNotMatch(html, new RegExp('\\b' + ['inner', 'HTML'].join('') + '\\b', 'i'), `docs/${file}: forbidden HTML sink`);
    assert.doesNotMatch(html, /<script\b[^>]*src="https?:/i, `docs/${file}: external script forbidden`);
    assert.doesNotMatch(html, /<link\b[^>]*href="https?:/i, `docs/${file}: external stylesheet forbidden`);
  }

  const indexHtml = fs.readFileSync(path.join(DOCS_DIR, 'index.html'), 'utf8');
  for (const fakePattern of [
    /50\+\s*happy\s*clients/i,
    /100\+\s*clients\s*served/i,
    /trusted\s+by\s+fortune\s+500/i,
    /as\s+seen\s+in\s+forbes/i,
    /5\.0\/5\s*from\s*\d+\s*reviews/i,
    /client\s+testimonials/i
  ]) {
    assert.doesNotMatch(indexHtml, fakePattern, `docs/index.html: fabricated testimonial pattern ${fakePattern}`);
  }
});

test('Repository hygiene: zero local paths, placeholders, unowned domains, fake Polar URLs, or GH013 secrets', () => {
  const files = listFilesRecursive(ROOT);
  const forbiddenPatterns = [
    new RegExp(['Make', 'Moneyv2'].join(''), 'i'),
    new RegExp(['C:', 'Users', ''].join('\\\\'), 'i'),
    new RegExp(['d:', 'projects', ''].join('\\\\'), 'i'),
    new RegExp(['tracks', '/'].join(''), 'i'),
    new RegExp('\\b' + ['Y', 'OUR_'].join('') + '[A-Z0-9_]+\\b'),
    new RegExp('\\b' + ['TO', 'DO'].join('') + '\\b'),
    new RegExp('\\b' + ['FIX', 'ME'].join('') + '\\b'),
    new RegExp('\\b' + ['T', 'BD'].join('') + '\\b'),
    new RegExp(['example', '\\.com'].join(''), 'i'),
    new RegExp(['pulseapps', '\\.dev'].join(''), 'i'),
    new RegExp(['yourstudio', '\\.com'].join(''), 'i'),
    new RegExp(['buy\\.', 'polar\\.sh'].join(''), 'i'),
    new RegExp(['polar', '_cl_'].join(''), 'i'),
    new RegExp(['gh', 'p_'].join('') + '[A-Za-z0-9]{20,}'),
    new RegExp(['github', '_pat_'].join('') + '[A-Za-z0-9_]{20,}'),
    new RegExp(['AK', 'IA'].join('') + '[0-9A-Z]{16}'),
    new RegExp(['sk_', 'live_'].join('') + '[A-Za-z0-9]{16,}'),
    new RegExp(['Verifier', ' Audit #'].join(''), 'i')
  ];

  for (const fullPath of files) {
    if (path.basename(fullPath) === 'package-lock.json') continue;
    const content = fs.readFileSync(fullPath, 'utf8');
    const rel = path.relative(ROOT, fullPath);
    for (const pat of forbiddenPatterns) {
      assert.doesNotMatch(content, pat, `${rel}: matched forbidden hygiene pattern ${pat}`);
    }
  }

  const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.ok(license.includes('MIT License'), 'LICENSE missing MIT header');
  assert.ok(license.includes('2026 Nguyen Thanh Nhan / VeriStack Studio'), 'LICENSE missing copyright holder');

  for (const rel of [
    'README.md',
    'docs/index.html',
    'docs/privacy.html',
    'docs/terms.html',
    'docs/security.html',
    'docs/support.html'
  ]) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(text.includes('Nguyen Thanh Nhan'), `${rel}: missing maintainer name`);
    assert.ok(text.includes('nguyennhanqng123@gmail.com'), `${rel}: missing real email`);
    assert.ok(text.includes('https://github.com/NGrey9/jira-worklog-pulse'), `${rel}: missing repo URL`);
    assert.ok(text.includes('https://ngrey9.github.io/veristack-studio/'), `${rel}: missing studio URL`);
  }
});

test('docs/site.js BigInt integer-cents estimator matches core billing math and Marketplace tiers', () => {
  const calc = loadSiteCalc();

  // Exact BigInt half-up rounding checks (mirrors src/core/worklog-engine.ts)
  assert.equal(calc.calculateAmountCents(30, 10001), 5001);
  assert.equal(calc.calculateAmountCents(180, 1999), 5997);
  assert.equal(calc.formatCents(25000000, 'USD'), '$250,000.00');
  assert.equal(calc.formatCents(16500, 'EUR'), '€165.00');
  assert.equal(calc.formatCents(14000, 'GBP'), '£140.00');

  const freeTeam = calc.calculatePulseEstimate({ seats: 10, billableMinutesPerSeat: 600, hourlyRateDollars: 100, currency: 'USD' });
  assert.equal(freeTeam.marketplaceMonthlyCents, 0);
  assert.equal(freeTeam.totalBillableFormatted, '$10,000.00');

  const stdTeam = calc.calculatePulseEstimate({ seats: 25, billableMinutesPerSeat: 4800, hourlyRateDollars: 125, currency: 'USD' });
  assert.equal(stdTeam.marketplaceMonthlyCents, 3000);
  assert.equal(stdTeam.marketplaceMonthlyFormatted, '$30.00 / mo');
  assert.equal(stdTeam.totalBillableFormatted, '$250,000.00');

  const growthTeam = calc.calculatePulseEstimate({ seats: 150, billableMinutesPerSeat: 600, hourlyRateDollars: 110, currency: 'EUR' });
  assert.equal(growthTeam.marketplaceMonthlyCents, 14250);
  assert.equal(growthTeam.totalBillableFormatted, '€165,000.00');
});
