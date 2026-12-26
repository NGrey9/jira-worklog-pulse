import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate as validateForgeManifest } from '@forge/manifest';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  evaluateManifestCompliance,
  type ParsedManifest
} from '../src/core/manifest-validator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(PROJECT_ROOT, 'manifest.yml');

describe('Atlassian Forge Manifest & "Runs on Atlassian" Zero-Egress Compliance', () => {
  it('passes static Zero-Egress / Runs on Atlassian compliance checks with 0 errors', () => {
    const rawYaml = readFileSync(MANIFEST_PATH, 'utf8');
    const parsed = parseYaml(rawYaml) as ParsedManifest;

    const report = evaluateManifestCompliance(parsed, PROJECT_ROOT);

    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.compliant).toBe(true);
    expect(report.runsOnAtlassianEligible).toBe(true);
    expect(report.summary.externalPermissionsPresent).toBe(false);
    expect(report.summary.staticExternalUrlsFound).toEqual([]);
    expect(report.summary.runtime).toBe('nodejs24.x');
    expect(report.summary.scopes).toEqual([
      'read:jira-work',
      'read:jira-user',
      'storage:app'
    ]);
    expect(report.summary.moduleKeys).toEqual(
      expect.arrayContaining([
        'jira:issuePanel',
        'jira:projectPage',
        'jira:globalPage',
        'trigger',
        'function'
      ])
    );
  });

  it('passes official Atlassian @forge/manifest FULL schema & reference validation', async () => {
    const originalCwd = process.cwd();
    try {
      process.chdir(PROJECT_ROOT);
      const result = await validateForgeManifest(false, MANIFEST_PATH);
      expect(result.errors ?? []).toEqual([]);
      expect(result.success).toBe(true);
    } finally {
      process.chdir(originalCwd);
    }
  });

  it('verifies production backend src/ contains zero external HTTP/fetch calls (Runs on Atlassian)', () => {
    const prodFiles = [
      'src/index.ts',
      'src/core/sla-engine.ts',
      'src/core/worklog-engine.ts',
      'src/core/exporter.ts',
      'src/storage/store.ts',
      'src/storage/forge-kvs-store.ts',
      'src/resolvers/authz.ts',
      'src/resolvers/pulse-resolver.ts',
      'src/triggers/issue-updated.ts'
    ];

    for (const relPath of prodFiles) {
      const content = readFileSync(path.join(PROJECT_ROOT, relPath), 'utf8');
      expect(content, `${relPath} must not call global fetch()`).not.toMatch(/\bfetch\s*\(/);
      expect(content, `${relPath} must not import external HTTP clients`).not.toMatch(
        /from\s+['"](?:axios|node-fetch|got|undici|node:http|node:https)['"]/
      );
      expect(content, `${relPath} must not embed external URLs`).not.toMatch(/https?:\/\//i);
    }
  });

  it('detects and rejects any external.fetch permission that would forfeit Runs on Atlassian badge', () => {
    const rawYaml = readFileSync(MANIFEST_PATH, 'utf8');
    const parsed = parseYaml(rawYaml) as ParsedManifest;

    const tampered: ParsedManifest = {
      ...parsed,
      permissions: {
        ...parsed.permissions,
        external: {
          fetch: {
            backend: ['https://third-party-collector.invalid']
          }
        }
      }
    };

    const report = evaluateManifestCompliance(tampered, PROJECT_ROOT);
    expect(report.compliant).toBe(false);
    expect(report.runsOnAtlassianEligible).toBe(false);
    expect(report.summary.externalPermissionsPresent).toBe(true);
    expect(report.errors.some((e) => e.includes('permissions.external'))).toBe(true);
  });
});
