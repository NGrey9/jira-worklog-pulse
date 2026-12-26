import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate as validateForgeManifest } from '@forge/manifest';
import { parse as parseYaml } from 'yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'manifest.yml');

const REQUIRED_SCOPES = ['read:jira-work', 'read:jira-user', 'storage:app'];
const REQUIRED_MODULES = [
  'jira:issuePanel',
  'jira:projectPage',
  'jira:globalPage',
  'trigger',
  'function'
];
const DISALLOWED_ROOT_KEYS = ['remotes', 'providers', 'connectModules'];
const EXTERNAL_URL_REGEX = /https?:\/\/[^\s"'`)<>]+/gi;

function collectFilesRecursive(dirPath) {
  const results = [];
  for (const entry of readdirSync(dirPath)) {
    const full = path.join(dirPath, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectFilesRecursive(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

async function main() {
  const rawYaml = readFileSync(MANIFEST_PATH, 'utf8');
  const manifest = parseYaml(rawYaml);
  const errors = [];

  // 1. Official Atlassian @forge/manifest schema & reference validation
  const originalCwd = process.cwd();
  let schemaResult;
  try {
    process.chdir(ROOT);
    schemaResult = await validateForgeManifest(false, MANIFEST_PATH);
  } finally {
    process.chdir(originalCwd);
  }

  if (!schemaResult.success || (schemaResult.errors && schemaResult.errors.length > 0)) {
    for (const err of schemaResult.errors ?? []) {
      errors.push(`@forge/manifest: ${typeof err === 'string' ? err : err.message ?? JSON.stringify(err)}`);
    }
  }

  // 2. "Runs on Atlassian" Zero-Egress static checks
  const runtimeName = manifest?.app?.runtime?.name;
  if (!['nodejs22.x', 'nodejs24.x', 'nodejs26.x'].includes(runtimeName)) {
    errors.push(`Unsupported Forge runtime: ${String(runtimeName)}`);
  }

  if (manifest?.permissions?.external && Object.keys(manifest.permissions.external).length > 0) {
    errors.push('Manifest declares permissions.external, violating Zero Data Egress / Runs on Atlassian');
  }

  for (const key of DISALLOWED_ROOT_KEYS) {
    if (manifest?.[key] !== undefined && manifest[key] !== null) {
      errors.push(`Manifest declares disallowed Runs on Atlassian block "${key}"`);
    }
  }

  const scopes = manifest?.permissions?.scopes ?? [];
  for (const reqScope of REQUIRED_SCOPES) {
    if (!scopes.includes(reqScope)) {
      errors.push(`Missing required scope "${reqScope}"`);
    }
  }

  const modules = manifest?.modules ?? {};
  for (const reqMod of REQUIRED_MODULES) {
    if (!Array.isArray(modules[reqMod]) || modules[reqMod].length === 0) {
      errors.push(`Missing required module "${reqMod}"`);
    }
  }

  const staticExternalUrls = [];
  for (const res of manifest?.resources ?? []) {
    const resolved = path.resolve(ROOT, res.path);
    if (!existsSync(resolved)) {
      errors.push(`Resource path does not exist: ${res.path}`);
      continue;
    }
    const files = statSync(resolved).isDirectory() ? collectFilesRecursive(resolved) : [resolved];
    for (const filePath of files) {
      const ext = path.extname(filePath).toLowerCase();
      if (!['.html', '.js', '.mjs', '.css', '.svg'].includes(ext)) continue;
      const content = readFileSync(filePath, 'utf8');
      for (const match of content.match(EXTERNAL_URL_REGEX) ?? []) {
        if (ext === '.svg' && match.startsWith('http://www.w3.org/')) continue;
        staticExternalUrls.push(`${path.relative(ROOT, filePath)}: ${match}`);
      }
    }
  }

  if (staticExternalUrls.length > 0) {
    errors.push(`External URLs found in static resources: ${staticExternalUrls.join('; ')}`);
  }

  const summary = {
    manifestPath: 'manifest.yml',
    forgeSchemaValid: Boolean(schemaResult.success),
    runsOnAtlassianEligible: errors.length === 0,
    runtime: runtimeName,
    architecture: manifest?.app?.runtime?.architecture,
    scopes,
    moduleKeys: Object.keys(modules),
    externalPermissionsPresent: Boolean(manifest?.permissions?.external),
    staticExternalUrlsFound: staticExternalUrls.length,
    errors
  };

  console.log(JSON.stringify(summary, null, 2));
  if (errors.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
