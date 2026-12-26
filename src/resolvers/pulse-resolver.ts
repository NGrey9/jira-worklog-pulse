import { randomUUID } from 'node:crypto';
import { makeResolver, type Request as ForgeResolverRequest } from '@forge/resolver';
import {
  exportBillingCsv,
  exportBillingJson,
  exportSlaAuditCsv
} from '../core/exporter.js';
import {
  evaluateIssueSla,
  selectSlaPolicyForIssue,
  summarizeTeamSla,
  validateBusinessCalendar,
  validateSlaPolicy
} from '../core/sla-engine.js';
import {
  type ActiveTimer,
  type ActorContext,
  AuthorizationError,
  type BillingReport,
  type BusinessCalendar,
  type RateCard,
  type RatedWorklogEntry,
  type SlaEvaluation,
  type SlaPolicy,
  type TeamSlaSummary,
  type Timesheet,
  TimesheetLockedError,
  type TimesheetPeriodType,
  type UserRole,
  ValidationError,
  type WorklogEntry
} from '../core/types.js';
import {
  approveTimesheet,
  buildBillingReport,
  createTimesheetDraft,
  isDateInPeriod,
  rateWorklogEntry,
  rejectTimesheet,
  resolvePeriodRange,
  submitTimesheet,
  validateRateCard,
  validateWorklogEntry
} from '../core/worklog-engine.js';
import { DEFAULT_SLA_POLICY, type PulseRepository } from '../storage/store.js';
import {
  assertRole,
  assertSelfOrRole,
  type ForgeRequestContext,
  type IdentityProvider
} from './authz.js';

export interface IssuePulseResponse {
  actor: ActorContext;
  issueKey: string;
  evaluation: SlaEvaluation | null;
  activeTimer: ActiveTimer | null;
  worklogs: RatedWorklogEntry[];
  totalIssueMinutes: number;
  totalBillableMinutes: number;
}

export interface LogWorkPayload {
  issueKey: string;
  projectKey?: string;
  epicKey?: string;
  issueType?: string;
  startedAt?: string;
  durationMinutes: number;
  billable: boolean;
  description: string;
  /** Rejected if supplied and differing from authenticated caller */
  userAccountId?: string;
}

export interface ToggleTimerPayload {
  issueKey: string;
  projectKey?: string;
  epicKey?: string;
  issueType?: string;
  billable?: boolean;
  description?: string;
}

export interface GetTimesheetPayload {
  userAccountId?: string;
  periodType?: TimesheetPeriodType;
  referenceDate?: string;
}

export interface SubmitTimesheetPayload {
  timesheetId: string;
  comment?: string;
}

export interface ReviewTimesheetPayload {
  timesheetId: string;
  decision: 'approve' | 'reject';
  comment?: string;
  reason?: string;
}

export interface BillingQueryPayload {
  projectKey?: string;
  userAccountId?: string;
  periodStart?: string;
  periodEnd?: string;
  includeBom?: boolean;
}

export interface AssignRolePayload {
  targetAccountId: string;
  role: UserRole;
}

export class PulseResolverService {
  private readonly repo: PulseRepository;
  private readonly identityProvider: IdentityProvider;
  private readonly nowIso: () => string;

  constructor(params: {
    repo: PulseRepository;
    identityProvider: IdentityProvider;
    nowIso?: () => string;
  }) {
    this.repo = params.repo;
    this.identityProvider = params.identityProvider;
    this.nowIso = params.nowIso ?? (() => new Date().toISOString());
  }

  async getAppMetadata(context: ForgeRequestContext): Promise<{
    app: string;
    version: string;
    runsOnAtlassian: true;
    zeroDataEgress: true;
    actor: ActorContext;
    rateCardCurrency: string;
    policiesCount: number;
    calendarsCount: number;
  }> {
    const actor = await this.identityProvider.resolveActor(context);
    const [rateCard, policies, calendars] = await Promise.all([
      this.repo.getRateCard(),
      this.repo.listSlaPolicies(),
      this.repo.listBusinessCalendars()
    ]);
    return {
      app: 'Worklog & SLA Pulse',
      version: '1.0.0',
      runsOnAtlassian: true,
      zeroDataEgress: true,
      actor,
      rateCardCurrency: rateCard.currency,
      policiesCount: policies.length,
      calendarsCount: calendars.length
    };
  }

  async getIssuePulse(
    payload: { issueKey?: string } | undefined,
    context: ForgeRequestContext
  ): Promise<IssuePulseResponse> {
    const actor = await this.identityProvider.resolveActor(context);
    const issueKey = (payload?.issueKey ?? context.extension?.issue?.key ?? '')
      .trim()
      .toUpperCase();

    if (!issueKey) {
      throw new ValidationError('issueKey is required');
    }

    const [timeline, policies, rateCard, activeTimer, allIssueWorklogs] =
      await Promise.all([
        this.repo.getIssueTimeline(issueKey),
        this.repo.listSlaPolicies(),
        this.repo.getRateCard(),
        this.repo.getActiveTimer(actor.accountId, issueKey),
        this.repo.listWorklogs({ issueKey })
      ]);

    let evaluation: SlaEvaluation | null = null;
    if (timeline) {
      const policy = selectSlaPolicyForIssue(timeline, policies) ?? DEFAULT_SLA_POLICY;
      const calendar = await this.repo.getBusinessCalendar(policy.calendarId);
      evaluation = evaluateIssueSla(timeline, policy, calendar, this.nowIso());
    }

    const isElevated = actor.role === 'manager' || actor.role === 'admin';
    const visibleWorklogs = isElevated
      ? allIssueWorklogs
      : allIssueWorklogs.filter((wl) => wl.userAccountId === actor.accountId);

    const ratedVisible = visibleWorklogs.map((wl) => rateWorklogEntry(wl, rateCard));

    const totalIssueMinutes = allIssueWorklogs.reduce(
      (sum, wl) => sum + wl.durationMinutes,
      0
    );
    const totalBillableMinutes = allIssueWorklogs.reduce(
      (sum, wl) => sum + (wl.billable ? wl.durationMinutes : 0),
      0
    );

    return {
      actor,
      issueKey,
      evaluation,
      activeTimer: activeTimer ?? null,
      worklogs: ratedVisible,
      totalIssueMinutes,
      totalBillableMinutes
    };
  }

  async toggleTimer(
    payload: ToggleTimerPayload,
    context: ForgeRequestContext
  ): Promise<{
    action: 'started' | 'stopped';
    activeTimer: ActiveTimer | null;
    createdWorklog: RatedWorklogEntry | null;
  }> {
    const actor = await this.identityProvider.resolveActor(context);
    const issueKey = (payload.issueKey || context.extension?.issue?.key || '')
      .trim()
      .toUpperCase();
    if (!issueKey) {
      throw new ValidationError('issueKey is required to toggle timer');
    }

    const existing = await this.repo.getActiveTimer(actor.accountId, issueKey);
    const now = this.nowIso();

    if (!existing) {
      const timeline = await this.repo.getIssueTimeline(issueKey);
      const projectKey = (
        payload.projectKey ??
        timeline?.projectKey ??
        context.extension?.project?.key ??
        issueKey.split('-')[0] ??
        'UNKNOWN'
      ).toUpperCase();

      const timer: ActiveTimer = {
        issueKey,
        projectKey,
        epicKey: payload.epicKey ?? timeline?.epicKey,
        issueType: payload.issueType ?? timeline?.issueType ?? 'Task',
        userAccountId: actor.accountId,
        userDisplayName: actor.displayName,
        billingRole: actor.billingRole ?? actor.role,
        startedAt: now,
        billable: payload.billable ?? true,
        description: payload.description?.trim() ?? ''
      };

      await this.repo.saveActiveTimer(timer);
      return { action: 'started', activeTimer: timer, createdWorklog: null };
    }

    await this.assertNoLockedTimesheetForDate(actor.accountId, existing.startedAt);

    const elapsedMs = Date.parse(now) - Date.parse(existing.startedAt);
    const durationMinutes = Math.max(1, Math.round(elapsedMs / 60_000));

    const entry: WorklogEntry = {
      id: `wl-timer-${randomUUID()}`,
      issueKey: existing.issueKey,
      projectKey: existing.projectKey,
      epicKey: existing.epicKey,
      issueType: existing.issueType,
      userAccountId: actor.accountId,
      userDisplayName: actor.displayName,
      billingRole: existing.billingRole,
      startedAt: existing.startedAt,
      durationMinutes,
      billable: payload.billable ?? existing.billable,
      description:
        payload.description?.trim() ||
        existing.description ||
        `Timed work on ${existing.issueKey}`,
      source: 'timer'
    };

    validateWorklogEntry(entry);
    await this.repo.saveWorklog(entry);
    await this.repo.deleteActiveTimer(actor.accountId, issueKey);

    const rateCard = await this.repo.getRateCard();
    return {
      action: 'stopped',
      activeTimer: null,
      createdWorklog: rateWorklogEntry(entry, rateCard)
    };
  }

  async logWork(
    payload: LogWorkPayload,
    context: ForgeRequestContext
  ): Promise<RatedWorklogEntry> {
    const actor = await this.identityProvider.resolveActor(context);

    // Explicitly block user impersonation in payload
    if (payload.userAccountId && payload.userAccountId !== actor.accountId) {
      throw new AuthorizationError(
        'Cannot log work on behalf of another user account'
      );
    }

    const issueKey = (payload.issueKey || context.extension?.issue?.key || '')
      .trim()
      .toUpperCase();
    if (!issueKey) {
      throw new ValidationError('issueKey is required');
    }

    const startedAt = payload.startedAt ?? this.nowIso();
    await this.assertNoLockedTimesheetForDate(actor.accountId, startedAt);

    const timeline = await this.repo.getIssueTimeline(issueKey);
    const projectKey = (
      payload.projectKey ??
      timeline?.projectKey ??
      context.extension?.project?.key ??
      issueKey.split('-')[0] ??
      'UNKNOWN'
    ).toUpperCase();

    const entry: WorklogEntry = {
      id: `wl-${randomUUID()}`,
      issueKey,
      projectKey,
      epicKey: payload.epicKey ?? timeline?.epicKey,
      issueType: payload.issueType ?? timeline?.issueType ?? 'Task',
      userAccountId: actor.accountId,
      userDisplayName: actor.displayName,
      billingRole: actor.billingRole ?? actor.role,
      startedAt,
      durationMinutes: payload.durationMinutes,
      billable: payload.billable,
      description: payload.description?.trim() ?? '',
      source: 'manual'
    };

    validateWorklogEntry(entry);
    await this.repo.saveWorklog(entry);

    const rateCard = await this.repo.getRateCard();
    return rateWorklogEntry(entry, rateCard);
  }

  async getTimesheet(
    payload: GetTimesheetPayload | undefined,
    context: ForgeRequestContext
  ): Promise<{ timesheet: Timesheet; entries: RatedWorklogEntry[] }> {
    const actor = await this.identityProvider.resolveActor(context);
    const targetAccountId = payload?.userAccountId?.trim() || actor.accountId;

    assertSelfOrRole(actor, targetAccountId, ['manager', 'admin'], 'getTimesheet');

    const periodType: TimesheetPeriodType = payload?.periodType ?? 'WEEKLY';
    const refDate = payload?.referenceDate ?? this.nowIso();
    const { periodStart, periodEnd } = resolvePeriodRange(refDate, periodType);
    const timesheetId = `ts:${targetAccountId}:${periodType}:${periodStart}`;

    const [existing, worklogs, rateCard] = await Promise.all([
      this.repo.getTimesheet(timesheetId),
      this.repo.listWorklogs({
        userAccountId: targetAccountId,
        periodStart,
        periodEnd
      }),
      this.repo.getRateCard()
    ]);

    const ratedEntries = worklogs.map((w) => rateWorklogEntry(w, rateCard));

    if (existing && existing.locked) {
      return { timesheet: existing, entries: ratedEntries };
    }

    const ownerDisplayName =
      existing?.userDisplayName ??
      worklogs[0]?.userDisplayName ??
      (targetAccountId === actor.accountId ? actor.displayName : targetAccountId);

    const refreshed = createTimesheetDraft({
      id: timesheetId,
      owner: {
        accountId: targetAccountId,
        displayName: ownerDisplayName,
        role: targetAccountId === actor.accountId ? actor.role : 'member'
      },
      periodType,
      periodStart,
      periodEnd,
      worklogs,
      rateCard,
      createdAt: existing?.auditTrail[0]?.timestamp ?? this.nowIso()
    });

    if (existing) {
      refreshed.status = existing.status;
      refreshed.rejectionReason = existing.rejectionReason;
      refreshed.reviewedAt = existing.reviewedAt;
      refreshed.reviewerAccountId = existing.reviewerAccountId;
      refreshed.auditTrail = existing.auditTrail;
    }

    await this.repo.saveTimesheet(refreshed);
    return { timesheet: refreshed, entries: ratedEntries };
  }

  async listTimesheets(
    payload: { userAccountId?: string } | undefined,
    context: ForgeRequestContext
  ): Promise<Timesheet[]> {
    const actor = await this.identityProvider.resolveActor(context);
    if (actor.role === 'member') {
      if (payload?.userAccountId && payload.userAccountId !== actor.accountId) {
        throw new AuthorizationError(
          'Members can only list their own timesheets'
        );
      }
      return this.repo.listTimesheets(actor.accountId);
    }

    return this.repo.listTimesheets(payload?.userAccountId);
  }

  async submitTimesheet(
    payload: SubmitTimesheetPayload,
    context: ForgeRequestContext
  ): Promise<Timesheet> {
    const actor = await this.identityProvider.resolveActor(context);
    const existing = await this.repo.getTimesheet(payload.timesheetId);
    if (!existing) {
      throw new ValidationError(`Timesheet "${payload.timesheetId}" not found`);
    }

    // Refresh totals from latest worklogs before locking
    const [worklogs, rateCard] = await Promise.all([
      this.repo.listWorklogs({
        userAccountId: existing.userAccountId,
        periodStart: existing.periodStart,
        periodEnd: existing.periodEnd
      }),
      this.repo.getRateCard()
    ]);

    const refreshed = createTimesheetDraft({
      id: existing.id,
      owner: {
        accountId: existing.userAccountId,
        displayName: existing.userDisplayName,
        role: actor.role
      },
      periodType: existing.periodType,
      periodStart: existing.periodStart,
      periodEnd: existing.periodEnd,
      worklogs,
      rateCard,
      createdAt: existing.auditTrail[0]?.timestamp ?? this.nowIso()
    });
    refreshed.status = existing.status;
    refreshed.locked = existing.locked;
    refreshed.auditTrail = existing.auditTrail;

    const submitted = submitTimesheet(refreshed, actor, this.nowIso(), payload.comment);

    // Stamp timesheetId on included worklogs
    for (const wl of worklogs) {
      if (wl.timesheetId !== submitted.id) {
        await this.repo.saveWorklog({ ...wl, timesheetId: submitted.id });
      }
    }

    await this.repo.saveTimesheet(submitted);
    return submitted;
  }

  async reviewTimesheet(
    payload: ReviewTimesheetPayload,
    context: ForgeRequestContext
  ): Promise<Timesheet> {
    const actor = await this.identityProvider.resolveActor(context);
    const existing = await this.repo.getTimesheet(payload.timesheetId);
    if (!existing) {
      throw new ValidationError(`Timesheet "${payload.timesheetId}" not found`);
    }

    const updated =
      payload.decision === 'approve'
        ? approveTimesheet(existing, actor, this.nowIso(), payload.comment)
        : rejectTimesheet(
            existing,
            actor,
            payload.reason ?? payload.comment ?? '',
            this.nowIso()
          );

    await this.repo.saveTimesheet(updated);
    return updated;
  }

  async getTeamSlaSummary(
    payload: { projectKey?: string } | undefined,
    context: ForgeRequestContext
  ): Promise<TeamSlaSummary> {
    await this.identityProvider.resolveActor(context);
    const projectKey = payload?.projectKey ?? context.extension?.project?.key;
    const [timelines, policies] = await Promise.all([
      this.repo.listIssueTimelines(projectKey),
      this.repo.listSlaPolicies()
    ]);

    const now = this.nowIso();
    const evaluations: SlaEvaluation[] = [];

    for (const timeline of timelines) {
      const policy = selectSlaPolicyForIssue(timeline, policies) ?? DEFAULT_SLA_POLICY;
      const calendar = await this.repo.getBusinessCalendar(policy.calendarId);
      evaluations.push(evaluateIssueSla(timeline, policy, calendar, now));
    }

    return summarizeTeamSla(evaluations, now);
  }

  async getBillingReport(
    payload: BillingQueryPayload | undefined,
    context: ForgeRequestContext
  ): Promise<BillingReport> {
    const actor = await this.identityProvider.resolveActor(context);

    let effectiveUserFilter = payload?.userAccountId;
    if (actor.role === 'member') {
      if (effectiveUserFilter && effectiveUserFilter !== actor.accountId) {
        throw new AuthorizationError(
          'Members cannot access billing reports for other users'
        );
      }
      effectiveUserFilter = actor.accountId;
    }

    const [worklogs, rateCard] = await Promise.all([
      this.repo.listWorklogs({
        projectKey: payload?.projectKey ?? context.extension?.project?.key,
        userAccountId: effectiveUserFilter,
        periodStart: payload?.periodStart,
        periodEnd: payload?.periodEnd
      }),
      this.repo.getRateCard()
    ]);

    return buildBillingReport(worklogs, rateCard, this.nowIso());
  }

  async exportBillingCsv(
    payload: BillingQueryPayload | undefined,
    context: ForgeRequestContext
  ): Promise<{ filename: string; mimeType: 'text/csv;charset=utf-8'; content: string }> {
    const report = await this.getBillingReport(payload, context);
    const dateStamp = this.nowIso().slice(0, 10);
    return {
      filename: `worklog-billing-${dateStamp}.csv`,
      mimeType: 'text/csv;charset=utf-8',
      content: exportBillingCsv(report, { includeBom: payload?.includeBom ?? false })
    };
  }

  async exportBillingJson(
    payload: BillingQueryPayload | undefined,
    context: ForgeRequestContext
  ): Promise<{ filename: string; mimeType: 'application/json'; content: string }> {
    const report = await this.getBillingReport(payload, context);
    const dateStamp = this.nowIso().slice(0, 10);
    return {
      filename: `worklog-billing-${dateStamp}.json`,
      mimeType: 'application/json',
      content: exportBillingJson(report)
    };
  }

  async exportSlaAuditCsv(
    payload: { projectKey?: string; includeBom?: boolean } | undefined,
    context: ForgeRequestContext
  ): Promise<{ filename: string; mimeType: 'text/csv;charset=utf-8'; content: string }> {
    const summary = await this.getTeamSlaSummary(payload, context);
    const dateStamp = this.nowIso().slice(0, 10);
    return {
      filename: `sla-audit-${dateStamp}.csv`,
      mimeType: 'text/csv;charset=utf-8',
      content: exportSlaAuditCsv(summary.evaluations, {
        includeBom: payload?.includeBom ?? false
      })
    };
  }

  async upsertRateCard(
    payload: RateCard,
    context: ForgeRequestContext
  ): Promise<RateCard> {
    const actor = await this.identityProvider.resolveActor(context);
    assertRole(actor, ['admin'], 'upsertRateCard');
    validateRateCard(payload);

    const saved: RateCard = {
      ...payload,
      updatedAt: this.nowIso(),
      updatedBy: actor.accountId
    };
    await this.repo.saveRateCard(saved);
    return saved;
  }

  async upsertSlaPolicy(
    payload: SlaPolicy,
    context: ForgeRequestContext
  ): Promise<SlaPolicy> {
    const actor = await this.identityProvider.resolveActor(context);
    assertRole(actor, ['admin'], 'upsertSlaPolicy');
    validateSlaPolicy(payload);

    await this.repo.saveSlaPolicy(payload);
    return payload;
  }

  async upsertBusinessCalendar(
    payload: BusinessCalendar,
    context: ForgeRequestContext
  ): Promise<BusinessCalendar> {
    const actor = await this.identityProvider.resolveActor(context);
    assertRole(actor, ['admin'], 'upsertBusinessCalendar');
    validateBusinessCalendar(payload);

    await this.repo.saveBusinessCalendar(payload);
    return payload;
  }

  async assignUserRole(
    payload: AssignRolePayload,
    context: ForgeRequestContext
  ): Promise<{ targetAccountId: string; role: UserRole }> {
    const actor = await this.identityProvider.resolveActor(context);
    assertRole(actor, ['admin'], 'assignUserRole');

    const target = payload.targetAccountId?.trim();
    if (!target) {
      throw new ValidationError('targetAccountId is required');
    }
    if (!['member', 'manager', 'admin'].includes(payload.role)) {
      throw new ValidationError(`Invalid role "${payload.role}"`);
    }

    await this.repo.setUserRoleBinding(target, payload.role);
    return { targetAccountId: target, role: payload.role };
  }

  private async assertNoLockedTimesheetForDate(
    userAccountId: string,
    startedAtIso: string
  ): Promise<void> {
    const timesheets = await this.repo.listTimesheets(userAccountId);
    const locked = timesheets.find(
      (ts) => ts.locked && isDateInPeriod(startedAtIso, ts.periodStart, ts.periodEnd)
    );
    if (locked) {
      throw new TimesheetLockedError(
        `Cannot modify worklogs for ${startedAtIso.slice(0, 10)}: timesheet "${locked.id}" is ${locked.status} and locked`
      );
    }
  }
}

/**
 * Wires `PulseResolverService` into an official `@forge/resolver` definition handler.
 */
export function createForgeResolverHandler(service: PulseResolverService) {
  return makeResolver({
    getAppMetadata: ({ context }: ForgeResolverRequest<unknown>) =>
      service.getAppMetadata(context as ForgeRequestContext),
    getIssuePulse: ({ payload, context }: ForgeResolverRequest<{ issueKey?: string }>) =>
      service.getIssuePulse(payload, context as ForgeRequestContext),
    toggleTimer: ({ payload, context }: ForgeResolverRequest<ToggleTimerPayload>) =>
      service.toggleTimer(payload, context as ForgeRequestContext),
    logWork: ({ payload, context }: ForgeResolverRequest<LogWorkPayload>) =>
      service.logWork(payload, context as ForgeRequestContext),
    getTimesheet: ({ payload, context }: ForgeResolverRequest<GetTimesheetPayload>) =>
      service.getTimesheet(payload, context as ForgeRequestContext),
    listTimesheets: ({
      payload,
      context
    }: ForgeResolverRequest<{ userAccountId?: string }>) =>
      service.listTimesheets(payload, context as ForgeRequestContext),
    submitTimesheet: ({ payload, context }: ForgeResolverRequest<SubmitTimesheetPayload>) =>
      service.submitTimesheet(payload, context as ForgeRequestContext),
    reviewTimesheet: ({ payload, context }: ForgeResolverRequest<ReviewTimesheetPayload>) =>
      service.reviewTimesheet(payload, context as ForgeRequestContext),
    getTeamSlaSummary: ({
      payload,
      context
    }: ForgeResolverRequest<{ projectKey?: string }>) =>
      service.getTeamSlaSummary(payload, context as ForgeRequestContext),
    getBillingReport: ({ payload, context }: ForgeResolverRequest<BillingQueryPayload>) =>
      service.getBillingReport(payload, context as ForgeRequestContext),
    exportBillingCsv: ({ payload, context }: ForgeResolverRequest<BillingQueryPayload>) =>
      service.exportBillingCsv(payload, context as ForgeRequestContext),
    exportBillingJson: ({ payload, context }: ForgeResolverRequest<BillingQueryPayload>) =>
      service.exportBillingJson(payload, context as ForgeRequestContext),
    exportSlaAuditCsv: ({
      payload,
      context
    }: ForgeResolverRequest<{ projectKey?: string; includeBom?: boolean }>) =>
      service.exportSlaAuditCsv(payload, context as ForgeRequestContext),
    upsertRateCard: ({ payload, context }: ForgeResolverRequest<RateCard>) =>
      service.upsertRateCard(payload, context as ForgeRequestContext),
    upsertSlaPolicy: ({ payload, context }: ForgeResolverRequest<SlaPolicy>) =>
      service.upsertSlaPolicy(payload, context as ForgeRequestContext),
    upsertBusinessCalendar: ({
      payload,
      context
    }: ForgeResolverRequest<BusinessCalendar>) =>
      service.upsertBusinessCalendar(payload, context as ForgeRequestContext),
    assignUserRole: ({ payload, context }: ForgeResolverRequest<AssignRolePayload>) =>
      service.assignUserRole(payload, context as ForgeRequestContext)
  });
}
