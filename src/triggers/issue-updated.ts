import { randomUUID } from 'node:crypto';
import { selectSlaPolicyForIssue } from '../core/sla-engine.js';
import {
  type IssueTimeline,
  type JiraChangelogItem,
  type StatusTransition,
  type WorklogEntry
} from '../core/types.js';
import { isDateInPeriod } from '../core/worklog-engine.js';
import { type PulseRepository } from '../storage/store.js';

export interface ForgeIssueEvent {
  eventType?: string;
  atlassianId?: string;
  associatedUsers?: Array<{ accountId?: string }>;
  issue: {
    id: string;
    key: string;
    fields: {
      summary?: string;
      created?: string;
      updated?: string;
      status?: {
        id?: string;
        name: string;
      };
      issuetype?: {
        name: string;
      };
      priority?: {
        name?: string;
      };
      project?: {
        key: string;
      };
      parent?: {
        key?: string;
      };
    };
  };
  changelog?: {
    id?: string;
    items?: JiraChangelogItem[];
  };
}

export interface TriggerProcessingResult {
  processed: boolean;
  issueKey: string;
  transitionsAdded: number;
  autoStoppedTimers: number;
  currentStatus: string;
}

function normalizeStatus(status: string): string {
  return status.trim().toLowerCase();
}

function extractProjectKey(issueKey: string, explicitProjectKey?: string): string {
  if (explicitProjectKey && explicitProjectKey.trim()) {
    return explicitProjectKey.trim().toUpperCase();
  }
  const dashIdx = issueKey.indexOf('-');
  return dashIdx > 0 ? issueKey.slice(0, dashIdx).toUpperCase() : 'UNKNOWN';
}

/**
 * Processes Forge `avi:jira:updated:issue` (and `avi:jira:created:issue`) events:
 *  1. Captures real-time Jira status transitions into KVS with changelog-ID idempotency.
 *  2. Auto-stops active timers when an issue moves into a pause/stop SLA status.
 */
export async function handleIssueUpdatedEvent(
  event: ForgeIssueEvent,
  repo: PulseRepository,
  nowIso: () => string = () => new Date().toISOString()
): Promise<TriggerProcessingResult> {
  if (!event?.issue?.key) {
    return {
      processed: false,
      issueKey: '',
      transitionsAdded: 0,
      autoStoppedTimers: 0,
      currentStatus: ''
    };
  }

  const issueKey = event.issue.key.toUpperCase();
  const fields = event.issue.fields ?? {};
  const projectKey = extractProjectKey(issueKey, fields.project?.key);
  const issueType = fields.issuetype?.name ?? 'Task';
  const currentStatus = fields.status?.name ?? 'To Do';
  const eventTime = fields.updated ?? nowIso();
  const createdAt = fields.created ?? eventTime;

  const statusItems = (event.changelog?.items ?? []).filter(
    (item) => (item.fieldId === 'status' || item.field === 'status') && Boolean(item.toString)
  );

  let timeline = await repo.getIssueTimeline(issueKey);
  if (!timeline) {
    const firstStatusChange = statusItems[0];
    timeline = {
      issueId: event.issue.id,
      issueKey,
      projectKey,
      issueType,
      priority: fields.priority?.name,
      summary: fields.summary,
      epicKey: fields.parent?.key,
      createdAt,
      initialStatus: firstStatusChange?.fromString ?? currentStatus,
      transitions: []
    };
  } else {
    // Keep issue metadata synchronized with latest Jira fields
    timeline.projectKey = projectKey;
    timeline.issueType = issueType;
    if (fields.priority?.name !== undefined) timeline.priority = fields.priority.name;
    if (fields.summary !== undefined) timeline.summary = fields.summary;
    if (fields.parent?.key !== undefined) timeline.epicKey = fields.parent.key;
  }

  const existingIds = new Set(
    timeline.transitions.map(
      (tr) => tr.id ?? `${tr.timestamp}:${tr.fromStatus ?? ''}->${tr.toStatus}`
    )
  );

  const actorAccountId = event.associatedUsers?.[0]?.accountId;
  let transitionsAdded = 0;

  for (let idx = 0; idx < statusItems.length; idx += 1) {
    const item = statusItems[idx];
    if (!item || !item.toString) continue;

    const transitionId = event.changelog?.id
      ? `${event.changelog.id}:${idx}`
      : `${eventTime}:${item.fromString ?? ''}->${item.toString}`;

    if (existingIds.has(transitionId)) {
      continue;
    }

    const transition: StatusTransition = {
      id: transitionId,
      timestamp: eventTime,
      fromStatus: item.fromString ?? null,
      toStatus: item.toString,
      actorAccountId
    };

    timeline.transitions.push(transition);
    existingIds.add(transitionId);
    transitionsAdded += 1;
  }

  timeline.transitions.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  await repo.saveIssueTimeline(timeline);

  // Check whether the latest status should auto-stop active timers on this issue
  let autoStoppedTimers = 0;
  const latestToStatus =
    statusItems.length > 0
      ? statusItems[statusItems.length - 1]?.toString ?? currentStatus
      : currentStatus;

  if (transitionsAdded > 0) {
    autoStoppedTimers = await autoStopTimersIfPausedOrStopped(
      timeline,
      latestToStatus,
      eventTime,
      repo
    );
  }

  return {
    processed: true,
    issueKey,
    transitionsAdded,
    autoStoppedTimers,
    currentStatus: latestToStatus
  };
}

async function autoStopTimersIfPausedOrStopped(
  timeline: IssueTimeline,
  newStatus: string,
  eventTimeIso: string,
  repo: PulseRepository
): Promise<number> {
  const policies = await repo.listSlaPolicies();
  const policy = selectSlaPolicyForIssue(timeline, policies);
  if (!policy) {
    return 0;
  }

  const stopOrPause = new Set([
    ...policy.pauseStatuses.map(normalizeStatus),
    ...policy.stopStatuses.map(normalizeStatus)
  ]);

  if (!stopOrPause.has(normalizeStatus(newStatus))) {
    return 0;
  }

  const timers = await repo.listActiveTimersForIssue(timeline.issueKey);
  if (timers.length === 0) {
    return 0;
  }

  const eventMs = Date.parse(eventTimeIso);
  let stoppedCount = 0;

  for (const timer of timers) {
    const startMs = Date.parse(timer.startedAt);
    const durationMinutes = Math.max(1, Math.round((eventMs - startMs) / 60_000));

    // Check if the user's timesheet covering timer.startedAt is already locked
    const userTimesheets = await repo.listTimesheets(timer.userAccountId);
    const hasLockedTimesheet = userTimesheets.some(
      (ts) => ts.locked && isDateInPeriod(timer.startedAt, ts.periodStart, ts.periodEnd)
    );

    if (!hasLockedTimesheet) {
      const worklog: WorklogEntry = {
        id: `wl-auto-${randomUUID()}`,
        issueKey: timer.issueKey,
        projectKey: timer.projectKey,
        epicKey: timer.epicKey,
        issueType: timer.issueType,
        userAccountId: timer.userAccountId,
        userDisplayName: timer.userDisplayName,
        billingRole: timer.billingRole,
        startedAt: timer.startedAt,
        durationMinutes,
        billable: timer.billable,
        description:
          timer.description ||
          `Auto-logged on status transition to "${newStatus}"`,
        source: 'auto-transition'
      };
      await repo.saveWorklog(worklog);
    }

    await repo.deleteActiveTimer(timer.userAccountId, timer.issueKey);
    stoppedCount += 1;
  }

  return stoppedCount;
}
