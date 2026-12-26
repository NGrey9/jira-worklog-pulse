import { describe, expect, it } from 'vitest';
import {
  AuthorizationError,
  type ActorContext,
  type RateCard,
  TimesheetLockedError,
  TimesheetStateError,
  ValidationError,
  type WorklogEntry
} from '../src/core/types.js';
import {
  approveTimesheet,
  assertTimesheetEditable,
  buildBillingReport,
  calculateAmountCents,
  createTimesheetDraft,
  formatCents,
  rateWorklogEntry,
  rejectTimesheet,
  resolvePeriodRange,
  submitTimesheet
} from '../src/core/worklog-engine.js';

describe('Billable Worklog & Approval Ledger Engine', () => {
  const rateCard: RateCard = {
    id: 'rc-1',
    currency: 'USD',
    defaultHourlyRateCents: 10000, // $100.00/h
    roleHourlyRateCents: {
      senior_engineer: 15000, // $150.00/h
      qa: 9500
    },
    userOverridesCents: {
      'u-principal': 20000
    },
    projectOverridesCents: {
      EUFIN: {
        currency: 'EUR',
        defaultHourlyRateCents: 13000,
        roleHourlyRateCents: {
          senior_engineer: 16500
        }
      },
      UKGOV: {
        currency: 'GBP',
        userOverridesCents: {
          'u-dev': 14000
        }
      }
    }
  };

  const devActor: ActorContext = {
    accountId: 'u-dev',
    displayName: 'An Nguyen',
    role: 'member',
    billingRole: 'senior_engineer'
  };

  const managerActor: ActorContext = {
    accountId: 'u-mgr',
    displayName: 'Minh Tran',
    role: 'manager',
    billingRole: 'manager'
  };

  const adminActor: ActorContext = {
    accountId: 'u-admin',
    displayName: 'Linh Pham',
    role: 'admin',
    billingRole: 'admin'
  };

  it('calculates exact integer cents with half-up rounding and zero floating-point drift', () => {
    // $100.00/h for 30m = $50.00 (5000 cents)
    expect(calculateAmountCents(30, 10000)).toBe(5000);
    // $100.01/h for 30m = 5000.5 cents -> exact commercial half-up = 5001 cents
    expect(calculateAmountCents(30, 10001)).toBe(5001);
    // $100.00/h for 20m = 3333.333... -> 3333 cents
    expect(calculateAmountCents(20, 10000)).toBe(3333);
    // $100.00/h for 40m = 6666.666... -> 6667 cents
    expect(calculateAmountCents(40, 10000)).toBe(6667);
    // Classic float trap: $19.99/h (1999 cents) for 180m (3h) = 5997 cents exact
    expect(calculateAmountCents(180, 1999)).toBe(5997);
    expect(formatCents(5997, 'USD')).toBe('$59.97');
    expect(formatCents(16500, 'EUR')).toBe('€165.00');
    expect(formatCents(14000, 'GBP')).toBe('£140.00');
  });

  it('resolves rate hierarchy across Project/User/Role overrides and multi-currency USD/EUR/GBP', () => {
    const entries: WorklogEntry[] = [
      {
        id: 'w1',
        issueKey: 'CORE-1',
        projectKey: 'CORE',
        epicKey: 'CORE-10',
        issueType: 'Story',
        userAccountId: 'u-dev',
        userDisplayName: 'An Nguyen',
        billingRole: 'senior_engineer',
        startedAt: '2026-05-04T09:00:00Z',
        durationMinutes: 90, // 1.5h * $150 = $225.00
        billable: true,
        description: 'Role rate',
        source: 'manual'
      },
      {
        id: 'w2',
        issueKey: 'EUFIN-2',
        projectKey: 'EUFIN',
        epicKey: 'EUFIN-20',
        issueType: 'Story',
        userAccountId: 'u-dev',
        userDisplayName: 'An Nguyen',
        billingRole: 'senior_engineer',
        startedAt: '2026-05-04T11:00:00Z',
        durationMinutes: 60, // 1h * €165 = €165.00 (project-role override)
        billable: true,
        description: 'Project role override EUR',
        source: 'manual'
      },
      {
        id: 'w3',
        issueKey: 'UKGOV-3',
        projectKey: 'UKGOV',
        issueType: 'Bug',
        userAccountId: 'u-dev',
        userDisplayName: 'An Nguyen',
        billingRole: 'senior_engineer',
        startedAt: '2026-05-04T13:00:00Z',
        durationMinutes: 45, // 0.75h * £140 = £105.00 (project-user override)
        billable: true,
        description: 'Project user override GBP',
        source: 'manual'
      },
      {
        id: 'w4',
        issueKey: 'CORE-2',
        projectKey: 'CORE',
        epicKey: 'CORE-10',
        issueType: 'Bug',
        userAccountId: 'u-dev',
        userDisplayName: 'An Nguyen',
        billingRole: 'senior_engineer',
        startedAt: '2026-05-04T15:00:00Z',
        durationMinutes: 60,
        billable: false,
        description: 'Internal standup',
        source: 'manual'
      }
    ];

    const rated1 = rateWorklogEntry(entries[0]!, rateCard);
    expect(rated1.rateSource).toBe('role-default');
    expect(rated1.amountCents).toBe(22500);

    const rated2 = rateWorklogEntry(entries[1]!, rateCard);
    expect(rated2.rateSource).toBe('project-role-override');
    expect(rated2.currency).toBe('EUR');
    expect(rated2.amountCents).toBe(16500);

    const rated3 = rateWorklogEntry(entries[2]!, rateCard);
    expect(rated3.rateSource).toBe('project-user-override');
    expect(rated3.currency).toBe('GBP');
    expect(rated3.amountCents).toBe(10500);

    const rated4 = rateWorklogEntry(entries[3]!, rateCard);
    expect(rated4.rateSource).toBe('non-billable');
    expect(rated4.amountCents).toBe(0);

    const report = buildBillingReport(entries, rateCard, '2026-05-05T00:00:00Z');
    expect(report.totalsByCurrency.USD.totalAmountCents).toBe(22500);
    expect(report.totalsByCurrency.USD.nonBillableMinutes).toBe(60);
    expect(report.totalsByCurrency.EUR.totalAmountCents).toBe(16500);
    expect(report.totalsByCurrency.GBP.totalAmountCents).toBe(10500);
    expect(report.byProject).toHaveLength(3);
    expect(report.byEpic.some((g) => g.groupKey === 'NO_EPIC')).toBe(true);
    expect(report.byIssueType.some((g) => g.groupKey === 'Story')).toBe(true);
    expect(report.byBillable.some((g) => g.groupKey === 'NON_BILLABLE')).toBe(true);
  });

  it('enforces timesheet approval state machine, locking, RBAC, and anti-self-approval', () => {
    const { periodStart, periodEnd } = resolvePeriodRange('2026-05-06', 'WEEKLY');
    expect(periodStart).toBe('2026-05-04');
    expect(periodEnd).toBe('2026-05-10');

    const worklogs: WorklogEntry[] = [
      {
        id: 'wl-1',
        issueKey: 'CORE-10',
        projectKey: 'CORE',
        issueType: 'Story',
        userAccountId: devActor.accountId,
        userDisplayName: devActor.displayName,
        billingRole: 'senior_engineer',
        startedAt: '2026-05-05T10:00:00Z',
        durationMinutes: 120,
        billable: true,
        description: 'Build Forge resolvers',
        source: 'manual'
      }
    ];

    const draft = createTimesheetDraft({
      id: 'ts-1',
      owner: devActor,
      periodType: 'WEEKLY',
      periodStart,
      periodEnd,
      worklogs,
      rateCard,
      createdAt: '2026-05-05T12:00:00Z'
    });

    expect(draft.status).toBe('DRAFT');
    expect(draft.locked).toBe(false);
    expect(draft.totalAmountCents).toBe(30000);

    // Manager cannot approve a DRAFT timesheet before submission
    expect(() =>
      approveTimesheet(draft, managerActor, '2026-05-06T09:00:00Z')
    ).toThrow(TimesheetStateError);

    // Another user cannot submit dev's timesheet
    expect(() =>
      submitTimesheet(draft, managerActor, '2026-05-06T09:00:00Z')
    ).toThrow(AuthorizationError);

    // Owner submits -> SUBMITTED & locked
    const submitted = submitTimesheet(draft, devActor, '2026-05-06T09:00:00Z');
    expect(submitted.status).toBe('SUBMITTED');
    expect(submitted.locked).toBe(true);
    expect(() => assertTimesheetEditable(submitted)).toThrow(TimesheetLockedError);

    // Privilege escalation: member cannot approve their own or anyone else's timesheet
    expect(() =>
      approveTimesheet(submitted, devActor, '2026-05-06T10:00:00Z')
    ).toThrow(AuthorizationError);

    // Rejection requires non-empty reason
    expect(() =>
      rejectTimesheet(submitted, managerActor, '   ', '2026-05-06T10:00:00Z')
    ).toThrow(ValidationError);

    // Manager rejects -> unlocked for revision
    const rejected = rejectTimesheet(
      submitted,
      managerActor,
      'Split billable and internal hours',
      '2026-05-06T10:05:00Z'
    );
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.locked).toBe(false);
    expect(() => assertTimesheetEditable(rejected)).not.toThrow();

    // Owner resubmits -> Manager approves
    const resubmitted = submitTimesheet(rejected, devActor, '2026-05-06T11:00:00Z');
    const approved = approveTimesheet(
      resubmitted,
      managerActor,
      '2026-05-06T12:00:00Z',
      'Verified against sprint report'
    );
    expect(approved.status).toBe('APPROVED');
    expect(approved.locked).toBe(true);
    expect(approved.reviewerAccountId).toBe(managerActor.accountId);
    expect(approved.auditTrail.map((e) => e.action)).toEqual([
      'CREATED',
      'SUBMITTED',
      'REJECTED',
      'SUBMITTED',
      'APPROVED'
    ]);
  });

  it('handles leap-year monthly boundaries, empty timesheet submission guards, and multi-currency separation', () => {
    expect(resolvePeriodRange('2024-02-15', 'MONTHLY')).toEqual({
      periodStart: '2024-02-01',
      periodEnd: '2024-02-29'
    });
    expect(resolvePeriodRange('2026-02-15', 'MONTHLY')).toEqual({
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28'
    });

    const emptyDraft = createTimesheetDraft({
      id: 'ts-empty',
      owner: devActor,
      periodType: 'WEEKLY',
      periodStart: '2026-05-04',
      periodEnd: '2026-05-10',
      worklogs: [],
      rateCard,
      createdAt: '2026-05-05T09:00:00Z'
    });
    expect(() =>
      submitTimesheet(emptyDraft, devActor, '2026-05-06T09:00:00Z')
    ).toThrow(ValidationError);

    // Mixed USD + EUR worklogs inside one weekly timesheet must keep per-currency cents separated
    const mixedDraft = createTimesheetDraft({
      id: 'ts-mixed',
      owner: devActor,
      periodType: 'WEEKLY',
      periodStart: '2026-05-04',
      periodEnd: '2026-05-10',
      worklogs: [
        {
          id: 'mx-1',
          issueKey: 'CORE-1',
          projectKey: 'CORE',
          issueType: 'Story',
          userAccountId: devActor.accountId,
          userDisplayName: devActor.displayName,
          billingRole: 'senior_engineer',
          startedAt: '2026-05-05T09:00:00Z',
          durationMinutes: 60,
          billable: true,
          description: 'USD work',
          source: 'manual'
        },
        {
          id: 'mx-2',
          issueKey: 'EUFIN-1',
          projectKey: 'EUFIN',
          issueType: 'Story',
          userAccountId: devActor.accountId,
          userDisplayName: devActor.displayName,
          billingRole: 'senior_engineer',
          startedAt: '2026-05-05T11:00:00Z',
          durationMinutes: 60,
          billable: true,
          description: 'EUR work',
          source: 'manual'
        }
      ],
      rateCard,
      createdAt: '2026-05-05T12:00:00Z'
    });

    expect(mixedDraft.totalsByCurrency.USD).toBe(15000);
    expect(mixedDraft.totalsByCurrency.EUR).toBe(16500);
    // Primary totalAmountCents must NOT conflate USD + EUR
    expect(mixedDraft.totalAmountCents).toBe(15000);

    // Reject negative/float money inputs
    expect(() => calculateAmountCents(-10, 10000)).toThrow(ValidationError);
    expect(() => calculateAmountCents(60, 100.5)).toThrow(ValidationError);
  });

  it('strictly blocks self-approval and self-rejection even for managers and admins', () => {
    const mgrWorklogs: WorklogEntry[] = [
      {
        id: 'wl-m1',
        issueKey: 'CORE-99',
        projectKey: 'CORE',
        issueType: 'Task',
        userAccountId: managerActor.accountId,
        userDisplayName: managerActor.displayName,
        billingRole: 'manager',
        startedAt: '2026-05-05T10:00:00Z',
        durationMinutes: 60,
        billable: true,
        description: 'Architecture review',
        source: 'manual'
      }
    ];

    const mgrDraft = createTimesheetDraft({
      id: 'ts-mgr',
      owner: managerActor,
      periodType: 'WEEKLY',
      periodStart: '2026-05-04',
      periodEnd: '2026-05-10',
      worklogs: mgrWorklogs,
      rateCard,
      createdAt: '2026-05-05T11:00:00Z'
    });

    const mgrSubmitted = submitTimesheet(mgrDraft, managerActor, '2026-05-06T09:00:00Z');

    // Manager tries to self-approve -> BLOCKED
    expect(() =>
      approveTimesheet(mgrSubmitted, managerActor, '2026-05-06T09:01:00Z')
    ).toThrow(AuthorizationError);

    // Manager tries to self-reject -> BLOCKED
    expect(() =>
      rejectTimesheet(mgrSubmitted, managerActor, 'oops', '2026-05-06T09:01:00Z')
    ).toThrow(AuthorizationError);

    // Different admin CAN approve manager's timesheet
    const approvedByAdmin = approveTimesheet(
      mgrSubmitted,
      adminActor,
      '2026-05-06T09:05:00Z'
    );
    expect(approvedByAdmin.status).toBe('APPROVED');

    // Admin also cannot self-approve their own timesheet
    const adminDraft = createTimesheetDraft({
      id: 'ts-admin',
      owner: adminActor,
      periodType: 'MONTHLY',
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
      worklogs: [
        {
          ...mgrWorklogs[0]!,
          id: 'wl-a1',
          userAccountId: adminActor.accountId,
          userDisplayName: adminActor.displayName
        }
      ],
      rateCard,
      createdAt: '2026-05-05T11:00:00Z'
    });
    const adminSubmitted = submitTimesheet(adminDraft, adminActor, '2026-05-06T09:00:00Z');
    expect(() =>
      approveTimesheet(adminSubmitted, adminActor, '2026-05-06T09:01:00Z')
    ).toThrow(AuthorizationError);
  });
});
