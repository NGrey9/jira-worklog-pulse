import {
  type ActorContext,
  AuthorizationError,
  type BillingGroupDimension,
  type BillingGroupSummary,
  type BillingReport,
  type CurrencyCode,
  type CurrencyTotals,
  type RateCard,
  type RatedWorklogEntry,
  type RateResolutionSource,
  type Timesheet,
  TimesheetLockedError,
  type TimesheetPeriodType,
  TimesheetStateError,
  ValidationError,
  type WorklogEntry
} from './types.js';

const VALID_CURRENCIES = new Set<CurrencyCode>(['USD', 'EUR', 'GBP']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function validateCurrency(currency: string): asserts currency is CurrencyCode {
  if (!VALID_CURRENCIES.has(currency as CurrencyCode)) {
    throw new ValidationError(
      `Unsupported currency "${currency}". Supported currencies: USD, EUR, GBP`
    );
  }
}

export function validateCents(amount: number, fieldName: string): void {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new ValidationError(
      `${fieldName} must be a non-negative integer in minor currency units (cents)`
    );
  }
}

export function validateRateCard(rateCard: RateCard): void {
  if (!rateCard.id.trim()) {
    throw new ValidationError('RateCard id is required');
  }
  validateCurrency(rateCard.currency);
  validateCents(rateCard.defaultHourlyRateCents, 'defaultHourlyRateCents');

  for (const [role, rate] of Object.entries(rateCard.roleHourlyRateCents)) {
    validateCents(rate, `roleHourlyRateCents.${role}`);
  }
  if (rateCard.userOverridesCents) {
    for (const [uid, rate] of Object.entries(rateCard.userOverridesCents)) {
      validateCents(rate, `userOverridesCents.${uid}`);
    }
  }
  if (rateCard.projectOverridesCents) {
    for (const [projectKey, override] of Object.entries(rateCard.projectOverridesCents)) {
      if (override.currency !== undefined) {
        validateCurrency(override.currency);
      }
      if (override.defaultHourlyRateCents !== undefined) {
        validateCents(
          override.defaultHourlyRateCents,
          `projectOverridesCents.${projectKey}.defaultHourlyRateCents`
        );
      }
      if (override.roleHourlyRateCents) {
        for (const [role, rate] of Object.entries(override.roleHourlyRateCents)) {
          validateCents(
            rate,
            `projectOverridesCents.${projectKey}.roleHourlyRateCents.${role}`
          );
        }
      }
      if (override.userOverridesCents) {
        for (const [uid, rate] of Object.entries(override.userOverridesCents)) {
          validateCents(
            rate,
            `projectOverridesCents.${projectKey}.userOverridesCents.${uid}`
          );
        }
      }
    }
  }
}

export function validateWorklogEntry(entry: WorklogEntry): void {
  if (!entry.id.trim()) {
    throw new ValidationError('Worklog id is required');
  }
  if (!entry.issueKey.trim() || !entry.projectKey.trim()) {
    throw new ValidationError('Worklog issueKey and projectKey are required');
  }
  if (!entry.userAccountId.trim()) {
    throw new ValidationError('Worklog userAccountId is required');
  }
  if (!Number.isSafeInteger(entry.durationMinutes) || entry.durationMinutes <= 0) {
    throw new ValidationError('Worklog durationMinutes must be a positive integer');
  }
  if (!Number.isFinite(Date.parse(entry.startedAt))) {
    throw new ValidationError(`Invalid worklog startedAt timestamp: "${entry.startedAt}"`);
  }
}

/**
 * Exact integer-cents computation for `durationMinutes` at `hourlyRateCents`,
 * using BigInt arithmetic with deterministic commercial half-up rounding (zero float error).
 */
export function calculateAmountCents(
  durationMinutes: number,
  hourlyRateCents: number
): number {
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 0) {
    throw new ValidationError('durationMinutes must be a non-negative integer');
  }
  validateCents(hourlyRateCents, 'hourlyRateCents');

  const numerator = BigInt(hourlyRateCents) * BigInt(durationMinutes) + 30n;
  const cents = numerator / 60n;
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ValidationError('Calculated amount exceeds MAX_SAFE_INTEGER');
  }
  return Number(cents);
}

export function formatCents(cents: number, currency: CurrencyCode): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, '0');
  const symbol = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
  return `${sign}${symbol}${major}.${minor}`;
}

export function formatCentsDecimal(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, '0');
  return `${sign}${major}.${minor}`;
}

/**
 * Resolves the applicable hourly rate (in integer cents) and currency for a worklog
 * following strict specificity precedence:
 *   Project+User > Project+Role > Project Default > Global User > Global Role > Global Default
 */
export function resolveRateForWorklog(
  entry: Pick<WorklogEntry, 'projectKey' | 'userAccountId' | 'billingRole' | 'billable'>,
  rateCard: RateCard
): {
  hourlyRateCents: number;
  currency: CurrencyCode;
  rateSource: RateResolutionSource;
} {
  validateRateCard(rateCard);

  const projectOverride = rateCard.projectOverridesCents?.[entry.projectKey];
  const currency: CurrencyCode = projectOverride?.currency ?? rateCard.currency;

  if (!entry.billable) {
    return {
      hourlyRateCents: 0,
      currency,
      rateSource: 'non-billable'
    };
  }

  const projectUserRate = projectOverride?.userOverridesCents?.[entry.userAccountId];
  if (projectUserRate !== undefined) {
    return {
      hourlyRateCents: projectUserRate,
      currency,
      rateSource: 'project-user-override'
    };
  }

  const projectRoleRate = projectOverride?.roleHourlyRateCents?.[entry.billingRole];
  if (projectRoleRate !== undefined) {
    return {
      hourlyRateCents: projectRoleRate,
      currency,
      rateSource: 'project-role-override'
    };
  }

  if (projectOverride?.defaultHourlyRateCents !== undefined) {
    return {
      hourlyRateCents: projectOverride.defaultHourlyRateCents,
      currency,
      rateSource: 'project-default'
    };
  }

  const globalUserRate = rateCard.userOverridesCents?.[entry.userAccountId];
  if (globalUserRate !== undefined) {
    return {
      hourlyRateCents: globalUserRate,
      currency,
      rateSource: 'user-override'
    };
  }

  const globalRoleRate = rateCard.roleHourlyRateCents[entry.billingRole];
  if (globalRoleRate !== undefined) {
    return {
      hourlyRateCents: globalRoleRate,
      currency,
      rateSource: 'role-default'
    };
  }

  return {
    hourlyRateCents: rateCard.defaultHourlyRateCents,
    currency,
    rateSource: 'global-default'
  };
}

export function rateWorklogEntry(
  entry: WorklogEntry,
  rateCard: RateCard
): RatedWorklogEntry {
  validateWorklogEntry(entry);
  const { hourlyRateCents, currency, rateSource } = resolveRateForWorklog(entry, rateCard);
  const amountCents = entry.billable
    ? calculateAmountCents(entry.durationMinutes, hourlyRateCents)
    : 0;

  return {
    ...entry,
    hourlyRateCents,
    amountCents,
    currency,
    rateSource
  };
}

export function groupRatedWorklogs(
  entries: RatedWorklogEntry[],
  dimension: BillingGroupDimension
): BillingGroupSummary[] {
  const buckets = new Map<string, BillingGroupSummary>();

  for (const entry of entries) {
    let groupKey: string;
    let label: string;

    switch (dimension) {
      case 'project':
        groupKey = entry.projectKey;
        label = entry.projectKey;
        break;
      case 'epic':
        groupKey = entry.epicKey ?? 'NO_EPIC';
        label = entry.epicKey ?? '(No Epic)';
        break;
      case 'user':
        groupKey = entry.userAccountId;
        label = entry.userDisplayName;
        break;
      case 'issueType':
        groupKey = entry.issueType;
        label = entry.issueType;
        break;
      case 'billable':
        groupKey = entry.billable ? 'BILLABLE' : 'NON_BILLABLE';
        label = entry.billable ? 'Billable' : 'Non-Billable';
        break;
    }

    const bucketKey = `${groupKey}::${entry.currency}`;
    const existing = buckets.get(bucketKey) ?? {
      dimension,
      groupKey,
      label,
      currency: entry.currency,
      entryCount: 0,
      totalMinutes: 0,
      billableMinutes: 0,
      nonBillableMinutes: 0,
      totalAmountCents: 0
    };

    existing.entryCount += 1;
    existing.totalMinutes += entry.durationMinutes;
    if (entry.billable) {
      existing.billableMinutes += entry.durationMinutes;
      existing.totalAmountCents += entry.amountCents;
    } else {
      existing.nonBillableMinutes += entry.durationMinutes;
    }

    buckets.set(bucketKey, existing);
  }

  return Array.from(buckets.values()).sort((a, b) => {
    if (b.totalAmountCents !== a.totalAmountCents) {
      return b.totalAmountCents - a.totalAmountCents;
    }
    if (b.totalMinutes !== a.totalMinutes) {
      return b.totalMinutes - a.totalMinutes;
    }
    return a.groupKey.localeCompare(b.groupKey);
  });
}

export function buildBillingReport(
  worklogs: WorklogEntry[],
  rateCard: RateCard,
  generatedAt: string
): BillingReport {
  validateRateCard(rateCard);

  const ratedEntries = worklogs.map((entry) => rateWorklogEntry(entry, rateCard));

  const totalsByCurrency: Record<CurrencyCode, CurrencyTotals> = {
    USD: {
      currency: 'USD',
      entryCount: 0,
      totalMinutes: 0,
      billableMinutes: 0,
      nonBillableMinutes: 0,
      totalAmountCents: 0
    },
    EUR: {
      currency: 'EUR',
      entryCount: 0,
      totalMinutes: 0,
      billableMinutes: 0,
      nonBillableMinutes: 0,
      totalAmountCents: 0
    },
    GBP: {
      currency: 'GBP',
      entryCount: 0,
      totalMinutes: 0,
      billableMinutes: 0,
      nonBillableMinutes: 0,
      totalAmountCents: 0
    }
  };

  for (const entry of ratedEntries) {
    const totals = totalsByCurrency[entry.currency];
    totals.entryCount += 1;
    totals.totalMinutes += entry.durationMinutes;
    if (entry.billable) {
      totals.billableMinutes += entry.durationMinutes;
      totals.totalAmountCents += entry.amountCents;
    } else {
      totals.nonBillableMinutes += entry.durationMinutes;
    }
  }

  return {
    generatedAt,
    entries: ratedEntries,
    totalsByCurrency,
    byProject: groupRatedWorklogs(ratedEntries, 'project'),
    byEpic: groupRatedWorklogs(ratedEntries, 'epic'),
    byUser: groupRatedWorklogs(ratedEntries, 'user'),
    byIssueType: groupRatedWorklogs(ratedEntries, 'issueType'),
    byBillable: groupRatedWorklogs(ratedEntries, 'billable')
  };
}

/**
 * Computes the UTC ISO week Monday..Sunday or calendar month YYYY-MM-01..last-day
 * boundaries for a given ISO timestamp or YYYY-MM-DD date string.
 */
export function resolvePeriodRange(
  referenceDateIso: string,
  periodType: TimesheetPeriodType
): { periodStart: string; periodEnd: string } {
  const datePart = referenceDateIso.slice(0, 10);
  if (!DATE_PATTERN.test(datePart)) {
    throw new ValidationError(`Invalid reference date: "${referenceDateIso}"`);
  }
  const [yStr, mStr, dStr] = datePart.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const base = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(base.getTime())) {
    throw new ValidationError(`Invalid calendar date: "${datePart}"`);
  }

  const fmt = (dt: Date): string =>
    `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;

  if (periodType === 'MONTHLY') {
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 0));
    return { periodStart: fmt(start), periodEnd: fmt(end) };
  }

  // ISO week: Monday (1) .. Sunday (7)
  const dow = base.getUTCDay() === 0 ? 7 : base.getUTCDay();
  const monday = new Date(Date.UTC(year, month - 1, day - (dow - 1)));
  const sunday = new Date(Date.UTC(year, month - 1, day + (7 - dow)));
  return { periodStart: fmt(monday), periodEnd: fmt(sunday) };
}

export function isDateInPeriod(
  startedAtIso: string,
  periodStart: string,
  periodEnd: string
): boolean {
  const dateKey = startedAtIso.slice(0, 10);
  return dateKey >= periodStart && dateKey <= periodEnd;
}

export function createTimesheetDraft(params: {
  id: string;
  owner: Pick<ActorContext, 'accountId' | 'displayName' | 'role'>;
  periodType: TimesheetPeriodType;
  periodStart: string;
  periodEnd: string;
  worklogs: WorklogEntry[];
  rateCard: RateCard;
  createdAt: string;
}): Timesheet {
  if (!DATE_PATTERN.test(params.periodStart) || !DATE_PATTERN.test(params.periodEnd)) {
    throw new ValidationError('periodStart and periodEnd must be YYYY-MM-DD');
  }
  if (params.periodEnd < params.periodStart) {
    throw new ValidationError('periodEnd must be on or after periodStart');
  }

  const ownerWorklogs = params.worklogs.filter(
    (wl) =>
      wl.userAccountId === params.owner.accountId &&
      isDateInPeriod(wl.startedAt, params.periodStart, params.periodEnd)
  );

  const rated = ownerWorklogs.map((wl) => rateWorklogEntry(wl, params.rateCard));

  let totalMinutes = 0;
  let billableMinutes = 0;
  let nonBillableMinutes = 0;
  const totalsByCurrency: Partial<Record<CurrencyCode, number>> = {};

  for (const item of rated) {
    totalMinutes += item.durationMinutes;
    if (item.billable) {
      billableMinutes += item.durationMinutes;
      totalsByCurrency[item.currency] =
        (totalsByCurrency[item.currency] ?? 0) + item.amountCents;
    } else {
      nonBillableMinutes += item.durationMinutes;
    }
  }

  const primaryCurrency: CurrencyCode = rated[0]?.currency ?? params.rateCard.currency;
  const totalAmountCents = totalsByCurrency[primaryCurrency] ?? 0;

  return {
    id: params.id,
    userAccountId: params.owner.accountId,
    userDisplayName: params.owner.displayName,
    periodType: params.periodType,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    status: 'DRAFT',
    locked: false,
    worklogIds: ownerWorklogs.map((w) => w.id),
    totalMinutes,
    billableMinutes,
    nonBillableMinutes,
    totalAmountCents,
    currency: primaryCurrency,
    totalsByCurrency,
    auditTrail: [
      {
        timestamp: params.createdAt,
        action: 'CREATED',
        actorAccountId: params.owner.accountId,
        actorRole: params.owner.role
      }
    ]
  };
}

export function assertTimesheetEditable(timesheet: Timesheet): void {
  if (timesheet.locked || timesheet.status === 'SUBMITTED' || timesheet.status === 'APPROVED') {
    throw new TimesheetLockedError(
      `Timesheet "${timesheet.id}" is ${timesheet.status} and locked against modifications`
    );
  }
}

/**
 * Transitions a timesheet from DRAFT or REJECTED -> SUBMITTED (locking worklogs).
 * Strictly enforces ownership: only the timesheet owner may submit their own timesheet.
 */
export function submitTimesheet(
  timesheet: Timesheet,
  actor: ActorContext,
  timestampIso: string,
  comment?: string
): Timesheet {
  if (actor.accountId !== timesheet.userAccountId) {
    throw new AuthorizationError(
      'Only the timesheet owner can submit their own timesheet for approval'
    );
  }
  if (timesheet.status !== 'DRAFT' && timesheet.status !== 'REJECTED') {
    throw new TimesheetStateError(
      `Cannot submit timesheet in status "${timesheet.status}" (expected DRAFT or REJECTED)`
    );
  }
  if (timesheet.worklogIds.length === 0 || timesheet.totalMinutes <= 0) {
    throw new ValidationError('Cannot submit an empty timesheet with 0 logged minutes');
  }

  return {
    ...timesheet,
    status: 'SUBMITTED',
    locked: true,
    submittedAt: timestampIso,
    rejectionReason: undefined,
    auditTrail: [
      ...timesheet.auditTrail,
      {
        timestamp: timestampIso,
        action: 'SUBMITTED',
        actorAccountId: actor.accountId,
        actorRole: actor.role,
        comment
      }
    ]
  };
}

/**
 * Approves a SUBMITTED timesheet.
 * Enforces strict RBAC (manager/admin only) and SOX segregation-of-duties (blocks self-approval
 * even for managers and admins).
 */
export function approveTimesheet(
  timesheet: Timesheet,
  actor: ActorContext,
  timestampIso: string,
  comment?: string
): Timesheet {
  if (actor.role !== 'manager' && actor.role !== 'admin') {
    throw new AuthorizationError(
      `Role "${actor.role}" is not permitted to approve timesheets (requires manager or admin)`
    );
  }
  if (actor.accountId === timesheet.userAccountId) {
    throw new AuthorizationError(
      'Self-approval is strictly prohibited: a user cannot approve their own timesheet'
    );
  }
  if (timesheet.status !== 'SUBMITTED') {
    throw new TimesheetStateError(
      `Cannot approve timesheet in status "${timesheet.status}" (expected SUBMITTED)`
    );
  }

  return {
    ...timesheet,
    status: 'APPROVED',
    locked: true,
    reviewedAt: timestampIso,
    reviewerAccountId: actor.accountId,
    rejectionReason: undefined,
    auditTrail: [
      ...timesheet.auditTrail,
      {
        timestamp: timestampIso,
        action: 'APPROVED',
        actorAccountId: actor.accountId,
        actorRole: actor.role,
        comment
      }
    ]
  };
}

/**
 * Rejects a SUBMITTED timesheet back to REJECTED (unlocking for user correction).
 * Requires manager/admin role, blocks self-review, and mandates a non-empty reason.
 */
export function rejectTimesheet(
  timesheet: Timesheet,
  actor: ActorContext,
  reason: string,
  timestampIso: string
): Timesheet {
  if (actor.role !== 'manager' && actor.role !== 'admin') {
    throw new AuthorizationError(
      `Role "${actor.role}" is not permitted to reject timesheets (requires manager or admin)`
    );
  }
  if (actor.accountId === timesheet.userAccountId) {
    throw new AuthorizationError(
      'Self-review is strictly prohibited: a user cannot reject their own timesheet'
    );
  }
  if (timesheet.status !== 'SUBMITTED') {
    throw new TimesheetStateError(
      `Cannot reject timesheet in status "${timesheet.status}" (expected SUBMITTED)`
    );
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new ValidationError('A non-empty rejection reason is required');
  }

  return {
    ...timesheet,
    status: 'REJECTED',
    locked: false,
    reviewedAt: timestampIso,
    reviewerAccountId: actor.accountId,
    rejectionReason: cleanReason,
    auditTrail: [
      ...timesheet.auditTrail,
      {
        timestamp: timestampIso,
        action: 'REJECTED',
        actorAccountId: actor.accountId,
        actorRole: actor.role,
        comment: cleanReason
      }
    ]
  };
}
