import { createHash } from 'node:crypto';
import {
  type BillingReport,
  type CurrencyCode,
  type RatedWorklogEntry,
  type SlaEvaluation,
  type TeamSlaSummary
} from './types.js';
import { formatCentsDecimal } from './worklog-engine.js';

/**
 * OWASP CWE-1236 CSV Formula Injection triggers:
 * '=', '+', '-', '@', '\t' (0x09), '\r' (0x0D) — including leading whitespace/control-char bypasses.
 */
const FORMULA_LEADING_CHAR = /^[=+\-@\t\r]/;
const FORMULA_AFTER_WHITESPACE = /^[\s\u0000-\u001F]+[=+\-@]/;

export interface CsvExportOptions {
  /** Prepend UTF-8 BOM (\uFEFF) for seamless Excel display of Unicode characters */
  includeBom?: boolean;
}

/**
 * Neutralizes spreadsheet formula injection payloads (`=`, `+`, `-`, `@`, `\t`, `\r`,
 * plus leading-whitespace bypass attempts) by prepending a single quote `'`.
 */
export function sanitizeCsvCell(rawValue: string): string {
  if (rawValue.length === 0) {
    return '';
  }
  if (
    FORMULA_LEADING_CHAR.test(rawValue) ||
    FORMULA_AFTER_WHITESPACE.test(rawValue)
  ) {
    return `'${rawValue}`;
  }
  return rawValue;
}

/**
 * Sanitizes and RFC-4180 escapes a single CSV text field.
 */
export function encodeCsvField(rawValue: string | number | boolean | undefined): string {
  if (rawValue === undefined || rawValue === null) {
    return '';
  }
  if (typeof rawValue === 'boolean') {
    return rawValue ? 'true' : 'false';
  }
  if (typeof rawValue === 'number') {
    if (!Number.isFinite(rawValue)) {
      return '';
    }
    const numStr = String(rawValue);
    // Negative numbers can trigger formula evaluation in some spreadsheets when combined with operators;
    // sanitize if negative just in case unless caller uses explicit non-negative columns.
    if (numStr.startsWith('-')) {
      return `"${sanitizeCsvCell(numStr)}"`;
    }
    return numStr;
  }

  const neutralized = sanitizeCsvCell(rawValue);
  const needsQuotes =
    neutralized.includes(',') ||
    neutralized.includes('"') ||
    neutralized.includes('\n') ||
    neutralized.includes('\r') ||
    neutralized.startsWith("'");

  if (!needsQuotes) {
    return neutralized;
  }
  return `"${neutralized.replaceAll('"', '""')}"`;
}

function serializeCsvRows(rows: string[][], options: CsvExportOptions = {}): string {
  const body = rows.map((row) => row.join(',')).join('\r\n');
  return options.includeBom ? `\uFEFF${body}\r\n` : `${body}\r\n`;
}

/**
 * Exports a Client Billing CSV ready for accounting & external customer invoicing,
 * with strict OWASP CSV Formula Injection protection across every user-supplied column.
 */
export function exportBillingCsv(
  report: BillingReport,
  options: CsvExportOptions = {}
): string {
  const header = [
    'worklog_id',
    'started_at',
    'project_key',
    'epic_key',
    'issue_key',
    'issue_type',
    'user_account_id',
    'user_display_name',
    'billing_role',
    'billable',
    'duration_minutes',
    'duration_hours',
    'hourly_rate',
    'amount',
    'currency',
    'rate_source',
    'timesheet_id',
    'description'
  ];

  const rows: string[][] = [header];

  const sortedEntries: RatedWorklogEntry[] = [...report.entries].sort((a, b) =>
    a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id)
  );

  for (const entry of sortedEntries) {
    const durationHours = (entry.durationMinutes / 60).toFixed(2);
    rows.push([
      encodeCsvField(entry.id),
      encodeCsvField(entry.startedAt),
      encodeCsvField(entry.projectKey),
      encodeCsvField(entry.epicKey ?? ''),
      encodeCsvField(entry.issueKey),
      encodeCsvField(entry.issueType),
      encodeCsvField(entry.userAccountId),
      encodeCsvField(entry.userDisplayName),
      encodeCsvField(entry.billingRole),
      encodeCsvField(entry.billable),
      encodeCsvField(entry.durationMinutes),
      encodeCsvField(durationHours),
      encodeCsvField(formatCentsDecimal(entry.hourlyRateCents)),
      encodeCsvField(formatCentsDecimal(entry.amountCents)),
      encodeCsvField(entry.currency),
      encodeCsvField(entry.rateSource),
      encodeCsvField(entry.timesheetId ?? ''),
      encodeCsvField(entry.description)
    ]);
  }

  return serializeCsvRows(rows, options);
}

/**
 * Exports Team SLA & Time-in-Status audit report to CSV with formula injection protection.
 */
export function exportSlaAuditCsv(
  evaluations: SlaEvaluation[],
  options: CsvExportOptions = {}
): string {
  const header = [
    'issue_key',
    'project_key',
    'issue_type',
    'summary',
    'policy_name',
    'current_status',
    'sla_state',
    'elapsed_business_minutes',
    'paused_business_minutes',
    'target_business_minutes',
    'remaining_business_minutes',
    'overage_business_minutes',
    'percent_consumed',
    'total_calendar_minutes',
    'evaluated_at'
  ];

  const rows: string[][] = [header];

  const sorted = [...evaluations].sort((a, b) => a.issueKey.localeCompare(b.issueKey));
  for (const ev of sorted) {
    rows.push([
      encodeCsvField(ev.issueKey),
      encodeCsvField(ev.projectKey),
      encodeCsvField(ev.issueType),
      encodeCsvField(ev.summary ?? ''),
      encodeCsvField(ev.policyName),
      encodeCsvField(ev.currentStatus),
      encodeCsvField(ev.state),
      encodeCsvField(ev.elapsedBusinessMinutes),
      encodeCsvField(ev.pausedBusinessMinutes),
      encodeCsvField(ev.targetBusinessMinutes),
      encodeCsvField(Math.max(0, ev.remainingBusinessMinutes)),
      encodeCsvField(ev.overageBusinessMinutes),
      encodeCsvField(ev.percentConsumed.toFixed(2)),
      encodeCsvField(ev.totalCalendarMinutes),
      encodeCsvField(ev.evaluatedAt)
    ]);
  }

  return serializeCsvRows(rows, options);
}

export interface BillingAuditJsonDocument {
  schemaVersion: '1.0.0';
  app: 'Worklog & SLA Pulse';
  runsOnAtlassian: true;
  zeroDataEgress: true;
  generatedAt: string;
  totalsByCurrency: Record<
    CurrencyCode,
    {
      currency: CurrencyCode;
      entryCount: number;
      totalMinutes: number;
      billableMinutes: number;
      nonBillableMinutes: number;
      totalAmountCents: number;
      totalAmountDecimal: string;
    }
  >;
  breakdowns: {
    byProject: BillingReport['byProject'];
    byEpic: BillingReport['byEpic'];
    byUser: BillingReport['byUser'];
    byIssueType: BillingReport['byIssueType'];
    byBillable: BillingReport['byBillable'];
  };
  entries: RatedWorklogEntry[];
  integritySha256: string;
}

/**
 * Exports a deterministic, tamper-evident JSON Client Billing Pack for accounting systems.
 */
export function exportBillingJson(report: BillingReport): string {
  const totalsByCurrency = {
    USD: {
      ...report.totalsByCurrency.USD,
      totalAmountDecimal: formatCentsDecimal(report.totalsByCurrency.USD.totalAmountCents)
    },
    EUR: {
      ...report.totalsByCurrency.EUR,
      totalAmountDecimal: formatCentsDecimal(report.totalsByCurrency.EUR.totalAmountCents)
    },
    GBP: {
      ...report.totalsByCurrency.GBP,
      totalAmountDecimal: formatCentsDecimal(report.totalsByCurrency.GBP.totalAmountCents)
    }
  };

  const payloadWithoutHash = {
    schemaVersion: '1.0.0' as const,
    app: 'Worklog & SLA Pulse' as const,
    runsOnAtlassian: true as const,
    zeroDataEgress: true as const,
    generatedAt: report.generatedAt,
    totalsByCurrency,
    breakdowns: {
      byProject: report.byProject,
      byEpic: report.byEpic,
      byUser: report.byUser,
      byIssueType: report.byIssueType,
      byBillable: report.byBillable
    },
    entries: [...report.entries].sort(
      (a, b) => a.startedAt.localeCompare(b.startedAt) || a.id.localeCompare(b.id)
    )
  };

  const integritySha256 = createHash('sha256')
    .update(JSON.stringify(payloadWithoutHash))
    .digest('hex');

  const doc: BillingAuditJsonDocument = {
    ...payloadWithoutHash,
    integritySha256
  };

  return JSON.stringify(doc, null, 2);
}

export function exportTeamSlaJson(summary: TeamSlaSummary): string {
  const payload = {
    schemaVersion: '1.0.0' as const,
    app: 'Worklog & SLA Pulse' as const,
    runsOnAtlassian: true as const,
    zeroDataEgress: true as const,
    ...summary
  };
  const integritySha256 = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');

  return JSON.stringify({ ...payload, integritySha256 }, null, 2);
}
