import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  type BillingAuditJsonDocument,
  encodeCsvField,
  exportBillingCsv,
  exportBillingJson,
  exportSlaAuditCsv,
  sanitizeCsvCell
} from '../src/core/exporter.js';
import { type RateCard, type SlaEvaluation, type WorklogEntry } from '../src/core/types.js';
import { buildBillingReport } from '../src/core/worklog-engine.js';

describe('Client Billing & Audit Exporter (CSV Formula Injection & Tamper-Evident JSON)', () => {
  it('neutralizes all OWASP CSV Formula Injection vectors (=, +, -, @, \\t, \\r and leading-space bypasses)', () => {
    const vectors = [
      '=CMD|\' /C calc\'!A0',
      '+SUM(A1:A10)',
      '-2+3+cmd|\' /C calc\'!A0',
      '@SUM(1+1)*cmd|\' /C calc\'!A0',
      '\t=HYPERLINK("http://evil.example","Click")',
      '\r=1+1',
      '   =HYPERLINK("http://evil.example")',
      '\n+1+1'
    ];

    for (const payload of vectors) {
      const sanitized = sanitizeCsvCell(payload);
      expect(sanitized.startsWith("'")).toBe(true);

      const encoded = encodeCsvField(payload);
      // Encoded field must be quoted and begin with "' (single quote inside double quotes)
      expect(encoded.startsWith('"\'')).toBe(true);
      expect(encoded.endsWith('"')).toBe(true);
    }

    // Benign strings remain untouched
    expect(sanitizeCsvCell('Implemented OAuth SSO')).toBe('Implemented OAuth SSO');
    expect(encodeCsvField('SimpleText')).toBe('SimpleText');
    // RFC 4180 escaping of internal quotes & commas
    expect(encodeCsvField('Fix "billing", v2')).toBe('"Fix ""billing"", v2"');
  });

  it('exports formula-safe Client Billing CSV and SHA-256 sealed Audit JSON', () => {
    const rateCard: RateCard = {
      id: 'rc-export',
      currency: 'USD',
      defaultHourlyRateCents: 12000,
      roleHourlyRateCents: { engineer: 12500 }
    };

    const worklogs: WorklogEntry[] = [
      {
        id: 'wl-inj-1',
        issueKey: 'SEC-1',
        projectKey: 'SEC',
        epicKey: 'SEC-10',
        issueType: 'Bug',
        userAccountId: 'u1',
        userDisplayName: '=HYPERLINK("http://attacker.invalid","CEO")',
        billingRole: 'engineer',
        startedAt: '2026-05-04T09:00:00Z',
        durationMinutes: 90,
        billable: true,
        description: '+cmd|\' /C powershell\'!A0, "urgent"',
        source: 'manual'
      }
    ];

    const report = buildBillingReport(worklogs, rateCard, '2026-05-04T12:00:00Z');
    const csv = exportBillingCsv(report, { includeBom: true });

    expect(csv.startsWith('\uFEFFworklog_id,')).toBe(true);
    // Malicious user name and description MUST be neutralized with leading single-quote
    expect(csv).toContain('"\'=HYPERLINK(""http://attacker.invalid"",""CEO"")"');
    expect(csv).toContain('"\'+cmd|\' /C powershell\'!A0, ""urgent"""');
    // Monetary figures exact: 90m @ $125.00/h = $187.50
    expect(csv).toContain(',125.00,187.50,USD,');

    const jsonText = exportBillingJson(report);
    const parsed = JSON.parse(jsonText) as BillingAuditJsonDocument;
    expect(parsed.runsOnAtlassian).toBe(true);
    expect(parsed.zeroDataEgress).toBe(true);
    expect(parsed.totalsByCurrency.USD.totalAmountCents).toBe(18750);
    expect(parsed.totalsByCurrency.USD.totalAmountDecimal).toBe('187.50');

    // Verify SHA-256 integrity seal independently
    const { integritySha256, ...withoutHash } = parsed;
    const recomputed = createHash('sha256')
      .update(JSON.stringify(withoutHash))
      .digest('hex');
    expect(integritySha256).toBe(recomputed);
  });

  it('sanitizes formula injection in SLA Audit CSV export', () => {
    const evals: SlaEvaluation[] = [
      {
        issueKey: 'SEC-9',
        projectKey: 'SEC',
        issueType: 'Incident',
        summary: '@SUM(1+9)*cmd|\' /C calc\'!A0',
        policyId: 'p1',
        policyName: '=2+2',
        currentStatus: 'In Progress',
        state: 'BREACHED',
        elapsedBusinessMinutes: 510,
        pausedBusinessMinutes: 30,
        totalCalendarMinutes: 900,
        targetBusinessMinutes: 480,
        remainingBusinessMinutes: -30,
        overageBusinessMinutes: 30,
        percentConsumed: 106.25,
        warningThresholdPercent: 80,
        isAtRisk: false,
        isBreached: true,
        isPaused: false,
        isCompleted: false,
        timeInStatus: [],
        evaluatedAt: '2026-05-04T17:30:00Z'
      }
    ];

    const csv = exportSlaAuditCsv(evals);
    expect(csv).toContain('"\'@SUM(1+9)*cmd|\' /C calc\'!A0"');
    expect(csv).toContain('"\'=2+2"');
    // remaining_business_minutes clamped to 0, overage_business_minutes = 30
    expect(csv).toContain(',510,30,480,0,30,106.25,');
  });
});
