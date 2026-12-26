import { describe, expect, it } from 'vitest';
import { createStandardBusinessCalendar } from '../src/core/sla-engine.js';
import {
  AuthorizationError,
  TimesheetLockedError,
  type ActorContext
} from '../src/core/types.js';
import { StaticIdentityProvider } from '../src/resolvers/authz.js';
import {
  createForgeResolverHandler,
  PulseResolverService
} from '../src/resolvers/pulse-resolver.js';
import { InMemoryStorageAdapter } from '../src/storage/memory-store.js';
import { PulseRepository } from '../src/storage/store.js';
import {
  type ForgeIssueEvent,
  handleIssueUpdatedEvent
} from '../src/triggers/issue-updated.js';

describe('End-to-End Integration: Forge Trigger + Resolvers + KVS Adapter + RBAC', () => {
  function setupEnvironment(initialNowIso = '2026-05-04T10:00:00Z') {
    let currentIso = initialNowIso;
    const setNow = (iso: string) => {
      currentIso = iso;
    };

    const store = new InMemoryStorageAdapter();
    const repo = new PulseRepository(store);

    const actors: ActorContext[] = [
      {
        accountId: 'acct-member',
        displayName: 'An Nguyen',
        role: 'member',
        billingRole: 'senior_engineer'
      },
      {
        accountId: 'acct-manager',
        displayName: 'Minh Tran',
        role: 'manager',
        billingRole: 'manager'
      },
      {
        accountId: 'acct-admin',
        displayName: 'Linh Pham',
        role: 'admin',
        billingRole: 'admin'
      }
    ];

    const identityProvider = new StaticIdentityProvider(actors, repo);
    const service = new PulseResolverService({
      repo,
      identityProvider,
      nowIso: () => currentIso
    });
    const forgeHandler = createForgeResolverHandler(service);

    return { store, repo, service, forgeHandler, setNow };
  }

  it('tracks real-time avi:jira:updated:issue transitions idempotently and auto-stops timers on pause status', async () => {
    const { repo, service, setNow } = setupEnvironment('2026-05-04T09:00:00Z');

    await repo.saveBusinessCalendar(
      createStandardBusinessCalendar({ id: 'cal-utc', timeZone: 'UTC' })
    );
    await repo.saveSlaPolicy({
      id: 'pol-acme',
      name: 'ACME 4h SLA',
      projectKey: 'ACME',
      targetBusinessMinutes: 240,
      warningThresholdPercent: 80,
      pauseStatuses: ['Waiting for Customer'],
      stopStatuses: ['Done'],
      calendarId: 'cal-utc'
    });

    // 1. Issue created / moved to In Progress at 09:00
    const ev1: ForgeIssueEvent = {
      eventType: 'avi:jira:updated:issue',
      associatedUsers: [{ accountId: 'acct-member' }],
      issue: {
        id: '1001',
        key: 'ACME-42',
        fields: {
          summary: 'Implement Forge Zero-Egress Storage',
          created: '2026-05-04T09:00:00Z',
          updated: '2026-05-04T09:15:00Z',
          status: { name: 'In Progress' },
          issuetype: { name: 'Story' },
          project: { key: 'ACME' }
        }
      },
      changelog: {
        id: 'chg-100',
        items: [
          {
            fieldId: 'status',
            fromString: 'To Do',
            toString: 'In Progress'
          }
        ]
      }
    };

    const res1 = await handleIssueUpdatedEvent(ev1, repo);
    expect(res1.processed).toBe(true);
    expect(res1.transitionsAdded).toBe(1);

    // Duplicate delivery of the exact same changelog ID must be idempotent
    const res1Dup = await handleIssueUpdatedEvent(ev1, repo);
    expect(res1Dup.transitionsAdded).toBe(0);

    // 2. Member starts a billable timer on ACME-42 at 09:30
    setNow('2026-05-04T09:30:00Z');
    const started = await service.toggleTimer(
      { issueKey: 'ACME-42', billable: true, description: 'Coding KVS adapter' },
      { accountId: 'acct-member' }
    );
    expect(started.action).toBe('started');

    // 3. Issue transitions to "Waiting for Customer" at 11:00 -> auto-stops timer (90m worklog!)
    const ev2: ForgeIssueEvent = {
      ...ev1,
      issue: {
        ...ev1.issue,
        fields: {
          ...ev1.issue.fields,
          updated: '2026-05-04T11:00:00Z',
          status: { name: 'Waiting for Customer' }
        }
      },
      changelog: {
        id: 'chg-101',
        items: [
          {
            fieldId: 'status',
            fromString: 'In Progress',
            toString: 'Waiting for Customer'
          }
        ]
      }
    };

    const res2 = await handleIssueUpdatedEvent(ev2, repo);
    expect(res2.transitionsAdded).toBe(1);
    expect(res2.autoStoppedTimers).toBe(1);

    // 4. Evaluate Issue Pulse at 13:00 (2h paused should NOT burn SLA budget!)
    setNow('2026-05-04T13:00:00Z');
    const pulse = await service.getIssuePulse(
      { issueKey: 'ACME-42' },
      { accountId: 'acct-member' }
    );

    expect(pulse.activeTimer).toBeNull();
    expect(pulse.worklogs).toHaveLength(1);
    expect(pulse.worklogs[0]?.durationMinutes).toBe(90);
    expect(pulse.worklogs[0]?.source).toBe('auto-transition');
    expect(pulse.evaluation?.state).toBe('PAUSED');
    expect(pulse.evaluation?.elapsedBusinessMinutes).toBe(120); // 09:00..11:00
    expect(pulse.evaluation?.pausedBusinessMinutes).toBe(120); // 11:00..13:00
  });

  it('enforces strict RBAC, blocks self-approval, prevents rate-card tampering & locks approved periods', async () => {
    const { service, forgeHandler, setNow } = setupEnvironment('2026-05-05T10:00:00Z');

    // 1. Unauthenticated caller rejected
    await expect(service.getAppMetadata({})).rejects.toThrow(AuthorizationError);

    // 2. Member & Manager CANNOT modify RateCard or SLA Policy (Admin-only)
    const maliciousRateCard = {
      id: 'rc-hack',
      currency: 'USD' as const,
      defaultHourlyRateCents: 999900,
      roleHourlyRateCents: {}
    };
    await expect(
      service.upsertRateCard(maliciousRateCard, { accountId: 'acct-member' })
    ).rejects.toThrow(AuthorizationError);
    await expect(
      service.upsertRateCard(maliciousRateCard, { accountId: 'acct-manager' })
    ).rejects.toThrow(AuthorizationError);

    // Admin CAN update RateCard
    const savedRate = await service.upsertRateCard(
      {
        id: 'rc-prod',
        currency: 'USD',
        defaultHourlyRateCents: 11000,
        roleHourlyRateCents: { senior_engineer: 16000, manager: 18000 }
      },
      { accountId: 'acct-admin' }
    );
    expect(savedRate.updatedBy).toBe('acct-admin');

    // 3. Member cannot spoof another user's accountId when logging work
    await expect(
      service.logWork(
        {
          issueKey: 'PROJ-1',
          durationMinutes: 60,
          billable: true,
          description: 'Spoof attempt',
          userAccountId: 'acct-manager'
        },
        { accountId: 'acct-member' }
      )
    ).rejects.toThrow(AuthorizationError);

    // 4. Member & Manager log legitimate work
    await service.logWork(
      {
        issueKey: 'PROJ-1',
        projectKey: 'PROJ',
        durationMinutes: 120,
        billable: true,
        description: 'Deliver API endpoint'
      },
      { accountId: 'acct-member' }
    );
    await service.logWork(
      {
        issueKey: 'PROJ-2',
        projectKey: 'PROJ',
        durationMinutes: 60,
        billable: true,
        description: 'Sprint planning'
      },
      { accountId: 'acct-manager' }
    );

    // 5. Member cannot read another user's billing report
    await expect(
      service.getBillingReport(
        { userAccountId: 'acct-manager' },
        { accountId: 'acct-member' }
      )
    ).rejects.toThrow(AuthorizationError);

    // Member's default billing report only shows their own entries ($320.00 = 120m @ $160/h)
    const memberBilling = await service.getBillingReport(
      {},
      { accountId: 'acct-member' }
    );
    expect(memberBilling.entries).toHaveLength(1);
    expect(memberBilling.totalsByCurrency.USD.totalAmountCents).toBe(32000);

    // Manager sees full project billing ($320 + $180 = $500.00)
    const mgrBilling = await service.getBillingReport({}, { accountId: 'acct-manager' });
    expect(mgrBilling.entries).toHaveLength(2);
    expect(mgrBilling.totalsByCurrency.USD.totalAmountCents).toBe(50000);

    // 6. Member builds & submits weekly timesheet -> period becomes LOCKED
    const { timesheet } = await service.getTimesheet(
      { periodType: 'WEEKLY', referenceDate: '2026-05-05' },
      { accountId: 'acct-member' }
    );
    const submitted = await service.submitTimesheet(
      { timesheetId: timesheet.id },
      { accountId: 'acct-member' }
    );
    expect(submitted.status).toBe('SUBMITTED');
    expect(submitted.locked).toBe(true);

    // Logging additional work into locked week is rejected
    setNow('2026-05-06T14:00:00Z');
    await expect(
      service.logWork(
        {
          issueKey: 'PROJ-1',
          durationMinutes: 30,
          billable: true,
          description: 'Sneaky post-submit edit'
        },
        { accountId: 'acct-member' }
      )
    ).rejects.toThrow(TimesheetLockedError);

    // Member self-approval blocked via @forge/resolver handler too!
    await expect(
      forgeHandler(
        {
          call: {
            functionKey: 'reviewTimesheet',
            payload: { timesheetId: timesheet.id, decision: 'approve' }
          },
          context: {} as never
        },
        { principal: { accountId: 'acct-member' } }
      )
    ).rejects.toThrow(AuthorizationError);

    // Manager approves Member's timesheet cleanly through @forge/resolver
    const approved = (await forgeHandler(
      {
        call: {
          functionKey: 'reviewTimesheet',
          payload: {
            timesheetId: timesheet.id,
            decision: 'approve',
            comment: 'LGTM'
          }
        },
        context: {} as never
      },
      { principal: { accountId: 'acct-manager' } }
    )) as { status: string; reviewerAccountId: string };

    expect(approved.status).toBe('APPROVED');
    expect(approved.reviewerAccountId).toBe('acct-manager');

    // Manager submits own timesheet -> Manager self-approval strictly blocked!
    const mgrTs = await service.getTimesheet(
      { periodType: 'WEEKLY', referenceDate: '2026-05-05' },
      { accountId: 'acct-manager' }
    );
    await service.submitTimesheet(
      { timesheetId: mgrTs.timesheet.id },
      { accountId: 'acct-manager' }
    );
    await expect(
      service.reviewTimesheet(
        { timesheetId: mgrTs.timesheet.id, decision: 'approve' },
        { accountId: 'acct-manager' }
      )
    ).rejects.toThrow(AuthorizationError);

    // 7. Export Billing CSV & JSON through Forge Resolver
    const csvExport = await service.exportBillingCsv({}, { accountId: 'acct-manager' });
    expect(csvExport.filename).toBe('worklog-billing-2026-05-06.csv');
    expect(csvExport.content).toContain('PROJ-1');
    expect(csvExport.content).toContain('320.00');
  });
});
