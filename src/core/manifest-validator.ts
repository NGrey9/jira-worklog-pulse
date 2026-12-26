import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface ParsedManifest {
  app?: {
    id?: string;
    runtime?: {
      name?: string;
      architecture?: string;
      memoryMB?: number;
    };
    licensing?: {
      enabled?: boolean;
    };
  };
  modules?: Record<string, unknown>;
  resources?: Array<{
    key?: string;
    path?: string;
  }>;
  permissions?: {
    scopes?: string[];
    external?: Record<string, unknown>;
    content?: Record<string, unknown>;
  };
  remotes?: unknown[];
  providers?: Record<string, unknown>;
  connectModules?: Record<string, unknown>;
}

export interface ManifestComplianceReport {
  compliant: boolean;
  runsOnAtlassianEligible: boolean;
  errors: string[];
  warnings: string[];
  summary: {
    runtime?: string;
    scopes: string[];
    moduleKeys: string[];
    externalPermissionsPresent: boolean;
    staticExternalUrlsFound: string[];
  };
}

const REQUIRED_SCOPES = ['read:jira-work', 'read:jira-user', 'storage:app'] as const;
const REQUIRED_MODULES = [
  'jira:issuePanel',
  'jira:projectPage',
  'jira:globalPage',
  'trigger',
  'function'
] as const;

const DISALLOWED_RUNS_ON_ATLASSIAN_ROOT_KEYS = [
  'remotes',
  'providers',
  'connectModules'
] as const;

const EXTERNAL_URL_REGEX = /https?:\/\/[^\s"'`)<>]+/gi;

function collectFilesRecursive(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dirPath)) {
    const full = path.join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectFilesRecursive(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

/**
 * Evaluates a parsed Forge `manifest.yml` + project root against Atlassian's
 * "Runs on Atlassian" (Zero Data Egress) rules and security hygiene checks.
 */
export function evaluateManifestCompliance(
  manifest: ParsedManifest,
  projectRootDir: string
): ManifestComplianceReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  const runtimeName = manifest.app?.runtime?.name;
  if (!runtimeName) {
    errors.push('Missing app.runtime.name in manifest.yml');
  } else if (!['nodejs22.x', 'nodejs24.x', 'nodejs26.x'].includes(runtimeName)) {
    errors.push(
      `Unsupported or deprecated Forge runtime "${runtimeName}" (use nodejs22.x, nodejs24.x, or nodejs26.x)`
    );
  }

  // Zero External Egress check ("Runs on Atlassian")
  const externalPermissions = manifest.permissions?.external;
  const externalPermissionsPresent =
    externalPermissions !== undefined &&
    externalPermissions !== null &&
    Object.keys(externalPermissions).length > 0;

  if (externalPermissionsPresent) {
    errors.push(
      'Manifest declares permissions.external (including external.fetch), violating Zero Data Egress / Runs on Atlassian requirement'
    );
  }

  for (const key of DISALLOWED_RUNS_ON_ATLASSIAN_ROOT_KEYS) {
    const val = manifest[key];
    if (
      val !== undefined &&
      val !== null &&
      ((Array.isArray(val) && val.length > 0) ||
        (!Array.isArray(val) && typeof val === 'object' && Object.keys(val).length > 0))
    ) {
      errors.push(
        `Manifest declares disallowed Runs on Atlassian block "${key}"`
      );
    }
  }

  // Check minimal scopes
  const scopes = manifest.permissions?.scopes ?? [];
  for (const required of REQUIRED_SCOPES) {
    if (!scopes.includes(required)) {
      errors.push(`Missing required minimal scope "${required}"`);
    }
  }

  const disallowedBroadScopes = scopes.filter(
    (s) => s.startsWith('write:') || s.startsWith('manage:') || s.startsWith('delete:')
  );
  if (disallowedBroadScopes.length > 0) {
    warnings.push(
      `Broad write/manage scopes detected (${disallowedBroadScopes.join(', ')}); verify least-privilege requirement`
    );
  }

  // Check required modules
  const modules = manifest.modules ?? {};
  const moduleKeys = Object.keys(modules);
  for (const mod of REQUIRED_MODULES) {
    const entries = modules[mod];
    if (!Array.isArray(entries) || entries.length === 0) {
      errors.push(`Missing required Forge module "${mod}"`);
    }
  }

  // Verify trigger listens to avi:jira:updated:issue
  const triggers = Array.isArray(modules['trigger'])
    ? (modules['trigger'] as Array<{ events?: unknown[] }>)
    : [];
  const hasIssueUpdatedTrigger = triggers.some(
    (t) => Array.isArray(t.events) && t.events.includes('avi:jira:updated:issue')
  );
  if (!hasIssueUpdatedTrigger) {
    errors.push('Missing trigger module subscribing to "avi:jira:updated:issue"');
  }

  // Verify local icons (no external http/https icon URLs)
  const issuePanels = Array.isArray(modules['jira:issuePanel'])
    ? (modules['jira:issuePanel'] as Array<{ icon?: string }>)
    : [];
  for (const panel of issuePanels) {
    if (panel.icon && /^https?:\/\//i.test(panel.icon)) {
      errors.push(
        `jira:issuePanel icon uses external URL "${panel.icon}"; use local resource:<key>;<file> for strict zero-egress`
      );
    }
  }

  // Verify declared resources exist on disk & scan static assets for external egress URLs
  const resources = manifest.resources ?? [];
  const staticExternalUrlsFound: string[] = [];

  for (const res of resources) {
    if (!res.key || !res.path) {
      errors.push('Resource entry missing key or path');
      continue;
    }
    const resolvedPath = path.resolve(projectRootDir, res.path);
    if (!existsSync(resolvedPath)) {
      errors.push(`Declared resource "${res.key}" path does not exist: ${res.path}`);
      continue;
    }
    const files = statSync(resolvedPath).isDirectory()
      ? collectFilesRecursive(resolvedPath)
      : [resolvedPath];

    for (const filePath of files) {
      const ext = path.extname(filePath).toLowerCase();
      if (!['.html', '.js', '.mjs', '.css', '.svg'].includes(ext)) continue;
      const content = readFileSync(filePath, 'utf8');
      const matches = content.match(EXTERNAL_URL_REGEX) ?? [];
      for (const match of matches) {
        // Allow XML namespace URI inside SVG files (not a network request)
        if (ext === '.svg' && match.startsWith('http://www.w3.org/')) {
          continue;
        }
        staticExternalUrlsFound.push(`${path.relative(projectRootDir, filePath)}: ${match}`);
      }
    }
  }

  if (staticExternalUrlsFound.length > 0) {
    errors.push(
      `Static UI resources contain external URLs (${staticExternalUrlsFound.join('; ')})`
    );
  }

  const runsOnAtlassianEligible =
    !externalPermissionsPresent &&
    staticExternalUrlsFound.length === 0 &&
    !DISALLOWED_RUNS_ON_ATLASSIAN_ROOT_KEYS.some((k) => manifest[k] !== undefined);

  return {
    compliant: errors.length === 0,
    runsOnAtlassianEligible,
    errors,
    warnings,
    summary: {
      runtime: runtimeName,
      scopes,
      moduleKeys,
      externalPermissionsPresent,
      staticExternalUrlsFound
    }
  };
}
