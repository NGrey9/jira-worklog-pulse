import {
  type BusinessCalendar,
  type DailyWorkingHours,
  type IssueTimeline,
  type JiraChangelogHistory,
  type SlaEvaluation,
  type SlaPolicy,
  type SlaState,
  type StatusBottleneck,
  type StatusDuration,
  type StatusTransition,
  type TeamSlaSummary,
  ValidationError,
  type WeekdayNumber
} from './types.js';

const MS_PER_MINUTE = 60_000;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getTimeZoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
      });
    } catch {
      throw new ValidationError(`Invalid IANA timezone: "${timeZone}"`);
    }
    formatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function getLocalDateParts(epochMs: number, timeZone: string): LocalDateParts {
  const formatter = getTimeZoneFormatter(timeZone);
  const parts = formatter.formatToParts(new Date(epochMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value);
        break;
      case 'month':
        month = Number(part.value);
        break;
      case 'day':
        day = Number(part.value);
        break;
      case 'hour':
        hour = Number(part.value) % 24;
        break;
      case 'minute':
        minute = Number(part.value);
        break;
      case 'second':
        second = Number(part.value);
        break;
      default:
        break;
    }
  }

  return { year, month, day, hour, minute, second };
}

function getTimeZoneOffsetMs(epochMs: number, timeZone: string): number {
  const parts = getLocalDateParts(epochMs, timeZone);
  const asUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0
  );
  // Strip sub-second component of epochMs when computing civil offset
  const flooredEpochMs = Math.floor(epochMs / 1000) * 1000;
  return asUtcMs - flooredEpochMs;
}

/**
 * Converts a civil wall-clock timestamp in `timeZone` into exact UTC epoch milliseconds.
 * Two-pass offset resolution cleanly handles DST spring-forward & fall-back transitions.
 */
export function zonedLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const targetUtcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const offset1 = getTimeZoneOffsetMs(targetUtcGuess, timeZone);
  const candidate1 = targetUtcGuess - offset1;
  const offset2 = getTimeZoneOffsetMs(candidate1, timeZone);
  if (offset1 === offset2) {
    return candidate1;
  }
  return targetUtcGuess - offset2;
}

function formatDateKey(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeStatus(status: string): string {
  return status.trim().toLowerCase();
}

function parseIsoTimestampMs(iso: string, fieldName: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    throw new ValidationError(`Invalid ISO timestamp for ${fieldName}: "${iso}"`);
  }
  return ms;
}

export function validateBusinessCalendar(calendar: BusinessCalendar): void {
  if (!calendar.id.trim()) {
    throw new ValidationError('Business calendar id is required');
  }
  getTimeZoneFormatter(calendar.timeZone);

  for (const [dayKey, hours] of Object.entries(calendar.workdays)) {
    const weekday = Number(dayKey);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throw new ValidationError(`Invalid weekday key in calendar: "${dayKey}"`);
    }
    if (!hours) continue;
    validateDailyHours(hours, weekday);
  }

  for (const holiday of calendar.holidays) {
    if (!DATE_KEY_PATTERN.test(holiday)) {
      throw new ValidationError(`Invalid holiday date "${holiday}" (expected YYYY-MM-DD)`);
    }
  }
}

function validateDailyHours(hours: DailyWorkingHours, weekday: number): void {
  if (
    !Number.isInteger(hours.startMinute) ||
    !Number.isInteger(hours.endMinute) ||
    hours.startMinute < 0 ||
    hours.startMinute >= 1440 ||
    hours.endMinute <= 0 ||
    hours.endMinute > 1440 ||
    hours.startMinute >= hours.endMinute
  ) {
    throw new ValidationError(
      `Invalid daily working hours for weekday ${weekday}: ${hours.startMinute}..${hours.endMinute}`
    );
  }
}

export function validateSlaPolicy(policy: SlaPolicy): void {
  if (!policy.id.trim()) {
    throw new ValidationError('SLA policy id is required');
  }
  if (!Number.isFinite(policy.targetBusinessMinutes) || policy.targetBusinessMinutes <= 0) {
    throw new ValidationError('SLA policy targetBusinessMinutes must be > 0');
  }
  if (
    !Number.isFinite(policy.warningThresholdPercent) ||
    policy.warningThresholdPercent <= 0 ||
    policy.warningThresholdPercent > 100
  ) {
    throw new ValidationError('SLA policy warningThresholdPercent must be in (0, 100]');
  }
}

/**
 * Default Mon–Fri 09:00–17:00 calendar factory for quick setup & tests.
 */
export function createStandardBusinessCalendar(
  overrides: Partial<BusinessCalendar> = {}
): BusinessCalendar {
  return {
    id: overrides.id ?? 'default-standard',
    name: overrides.name ?? 'Standard Mon–Fri (09:00–17:00)',
    timeZone: overrides.timeZone ?? 'UTC',
    workdays: overrides.workdays ?? {
      1: { startMinute: 9 * 60, endMinute: 17 * 60 },
      2: { startMinute: 9 * 60, endMinute: 17 * 60 },
      3: { startMinute: 9 * 60, endMinute: 17 * 60 },
      4: { startMinute: 9 * 60, endMinute: 17 * 60 },
      5: { startMinute: 9 * 60, endMinute: 17 * 60 }
    },
    holidays: overrides.holidays ?? []
  };
}

/**
 * Computes exact business milliseconds elapsed between `startMs` and `endMs`
 * according to the calendar's IANA timezone, weekday working windows, and custom holidays.
 */
export function calculateBusinessMilliseconds(
  startMs: number,
  endMs: number,
  calendar: BusinessCalendar
): number {
  validateBusinessCalendar(calendar);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new ValidationError('startMs and endMs must be finite numbers');
  }
  if (endMs <= startMs) {
    return 0;
  }

  const holidaySet = new Set(calendar.holidays);
  const startLocal = getLocalDateParts(startMs, calendar.timeZone);
  const endLocal = getLocalDateParts(endMs, calendar.timeZone);

  // Step purely in civil dates (UTC noon-safe Date.UTC stepping avoids DST 23h/25h skips)
  const startCivilUtc = Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day);
  const endCivilUtc = Date.UTC(endLocal.year, endLocal.month - 1, endLocal.day);
  const msPerCivilDay = 86_400_000;

  let totalBusinessMs = 0;

  for (let civilMs = startCivilUtc; civilMs <= endCivilUtc; civilMs += msPerCivilDay) {
    const civilDate = new Date(civilMs);
    const year = civilDate.getUTCFullYear();
    const month = civilDate.getUTCMonth() + 1;
    const day = civilDate.getUTCDate();
    const weekday = civilDate.getUTCDay() as WeekdayNumber;
    const dateKey = formatDateKey(year, month, day);

    if (holidaySet.has(dateKey)) {
      continue;
    }

    const workingHours = calendar.workdays[weekday];
    if (!workingHours) {
      continue;
    }

    const startHour = Math.floor(workingHours.startMinute / 60);
    const startMin = workingHours.startMinute % 60;
    const windowStartMs = zonedLocalToUtcMs(
      year,
      month,
      day,
      startHour,
      startMin,
      calendar.timeZone
    );

    let windowEndMs: number;
    if (workingHours.endMinute === 1440) {
      const nextDay = new Date(civilMs + msPerCivilDay);
      windowEndMs = zonedLocalToUtcMs(
        nextDay.getUTCFullYear(),
        nextDay.getUTCMonth() + 1,
        nextDay.getUTCDate(),
        0,
        0,
        calendar.timeZone
      );
    } else {
      const endHour = Math.floor(workingHours.endMinute / 60);
      const endMin = workingHours.endMinute % 60;
      windowEndMs = zonedLocalToUtcMs(
        year,
        month,
        day,
        endHour,
        endMin,
        calendar.timeZone
      );
    }

    if (windowEndMs <= windowStartMs) {
      continue;
    }

    const overlapStart = Math.max(startMs, windowStartMs);
    const overlapEnd = Math.min(endMs, windowEndMs);
    if (overlapEnd > overlapStart) {
      totalBusinessMs += overlapEnd - overlapStart;
    }
  }

  return totalBusinessMs;
}

/**
 * Convenience wrapper returning business minutes rounded to the nearest minute
 * (exact for minute-aligned ISO timestamps).
 */
export function calculateBusinessMinutes(
  startIso: string,
  endIso: string,
  calendar: BusinessCalendar
): number {
  const startMs = parseIsoTimestampMs(startIso, 'startIso');
  const endMs = parseIsoTimestampMs(endIso, 'endIso');
  const ms = calculateBusinessMilliseconds(startMs, endMs, calendar);
  return Math.round(ms / MS_PER_MINUTE);
}

/**
 * Replays raw Jira REST API changelog histories (or webhook histories) into a
 * normalized, deduplicated, chronologically sorted `IssueTimeline`.
 */
export function replayJiraChangelog(params: {
  issueId: string;
  issueKey: string;
  projectKey: string;
  issueType: string;
  priority?: string;
  summary?: string;
  epicKey?: string;
  createdAt: string;
  currentStatus: string;
  histories: JiraChangelogHistory[];
}): IssueTimeline {
  parseIsoTimestampMs(params.createdAt, 'createdAt');

  const seenIds = new Set<string>();
  const transitions: StatusTransition[] = [];

  for (const history of params.histories) {
    const statusItems = history.items.filter(
      (item) => item.fieldId === 'status' || item.field === 'status'
    );
    if (statusItems.length === 0) {
      continue;
    }

    for (let idx = 0; idx < statusItems.length; idx += 1) {
      const item = statusItems[idx];
      if (!item || !item.toString) {
        continue;
      }

      const dedupeKey = history.id
        ? `${history.id}:${idx}`
        : `${history.created}:${item.fromString ?? ''}->${item.toString}`;
      if (seenIds.has(dedupeKey)) {
        continue;
      }
      seenIds.add(dedupeKey);

      parseIsoTimestampMs(history.created, `history[${history.id}].created`);

      transitions.push({
        id: dedupeKey,
        timestamp: history.created,
        fromStatus: item.fromString ?? null,
        toStatus: item.toString,
        actorAccountId: history.author?.accountId
      });
    }
  }

  transitions.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const firstTransition = transitions[0];
  const initialStatus = firstTransition?.fromStatus ?? params.currentStatus;

  return {
    issueId: params.issueId,
    issueKey: params.issueKey,
    projectKey: params.projectKey,
    issueType: params.issueType,
    priority: params.priority,
    summary: params.summary,
    epicKey: params.epicKey,
    createdAt: params.createdAt,
    initialStatus,
    transitions
  };
}

/**
 * Evaluates Time-in-Status and Business-Hours SLA metrics for a single Jira issue.
 */
export function evaluateIssueSla(
  timeline: IssueTimeline,
  policy: SlaPolicy,
  calendar: BusinessCalendar,
  evaluatedAtIso: string
): SlaEvaluation {
  validateBusinessCalendar(calendar);
  validateSlaPolicy(policy);

  const createdMs = parseIsoTimestampMs(timeline.createdAt, 'timeline.createdAt');
  const evaluatedAtMs = parseIsoTimestampMs(evaluatedAtIso, 'evaluatedAtIso');

  const pauseSet = new Set(policy.pauseStatuses.map(normalizeStatus));
  const stopSet = new Set(policy.stopStatuses.map(normalizeStatus));
  const startSet =
    policy.startStatuses && policy.startStatuses.length > 0
      ? new Set(policy.startStatuses.map(normalizeStatus))
      : null;

  // Deduplicate and sort transitions up to evaluatedAtMs
  const dedupedTransitions: StatusTransition[] = [];
  const seen = new Set<string>();
  const sorted = [...timeline.transitions].sort(
    (a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
  );

  for (const tr of sorted) {
    const trMs = parseIsoTimestampMs(tr.timestamp, 'transition.timestamp');
    if (trMs > evaluatedAtMs) {
      continue;
    }
    const key = tr.id ?? `${tr.timestamp}:${tr.fromStatus ?? ''}->${tr.toStatus}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    dedupedTransitions.push(tr);
  }

  interface StatusAccumulator {
    displayName: string;
    calendarMs: number;
    businessMs: number;
    entries: number;
    isPausedStatus: boolean;
    isStopStatus: boolean;
  }

  const statusAccumulators = new Map<string, StatusAccumulator>();

  const recordSegment = (
    statusName: string,
    segStartMs: number,
    segEndMs: number,
    isNewEntry: boolean
  ): { calendarMs: number; businessMs: number } => {
    const norm = normalizeStatus(statusName);
    let acc = statusAccumulators.get(norm);
    if (!acc) {
      acc = {
        displayName: statusName,
        calendarMs: 0,
        businessMs: 0,
        entries: 0,
        isPausedStatus: pauseSet.has(norm),
        isStopStatus: stopSet.has(norm)
      };
      statusAccumulators.set(norm, acc);
    }
    if (isNewEntry) {
      acc.entries += 1;
    }
    if (segEndMs <= segStartMs) {
      return { calendarMs: 0, businessMs: 0 };
    }
    const calendarMs = segEndMs - segStartMs;
    const businessMs = calculateBusinessMilliseconds(segStartMs, segEndMs, calendar);
    acc.calendarMs += calendarMs;
    acc.businessMs += businessMs;
    return { calendarMs, businessMs };
  };

  let currentStatus = timeline.initialStatus;
  let cursorMs = createdMs;
  let slaStarted = startSet === null || startSet.has(normalizeStatus(currentStatus));
  let elapsedBusinessMs = 0;
  let pausedBusinessMs = 0;
  let totalCalendarMs = 0;

  // Register initial status entry
  recordSegment(currentStatus, cursorMs, cursorMs, true);

  const applySegmentToSla = (
    statusName: string,
    segStartMs: number,
    segEndMs: number
  ): void => {
    const norm = normalizeStatus(statusName);
    const { calendarMs, businessMs } = recordSegment(statusName, segStartMs, segEndMs, false);
    totalCalendarMs += calendarMs;

    if (!slaStarted) {
      return;
    }
    if (stopSet.has(norm)) {
      return;
    }
    if (pauseSet.has(norm)) {
      pausedBusinessMs += businessMs;
      return;
    }
    elapsedBusinessMs += businessMs;
  };

  for (const transition of dedupedTransitions) {
    const trMs = Date.parse(transition.timestamp);
    const effectiveEndMs = Math.max(cursorMs, trMs);

    applySegmentToSla(currentStatus, cursorMs, effectiveEndMs);

    currentStatus = transition.toStatus;
    cursorMs = effectiveEndMs;

    if (!slaStarted && startSet && startSet.has(normalizeStatus(currentStatus))) {
      slaStarted = true;
    }

    recordSegment(currentStatus, cursorMs, cursorMs, true);
  }

  // Final open segment from last transition (or creation) to evaluatedAtMs
  if (evaluatedAtMs > cursorMs) {
    applySegmentToSla(currentStatus, cursorMs, evaluatedAtMs);
  }

  const targetBusinessMs = policy.targetBusinessMinutes * MS_PER_MINUTE;
  const elapsedBusinessMinutes = Math.round(elapsedBusinessMs / MS_PER_MINUTE);
  const pausedBusinessMinutes = Math.round(pausedBusinessMs / MS_PER_MINUTE);
  const totalCalendarMinutes = Math.round(totalCalendarMs / MS_PER_MINUTE);
  const overageBusinessMinutes =
    elapsedBusinessMs > targetBusinessMs
      ? Math.ceil((elapsedBusinessMs - targetBusinessMs) / MS_PER_MINUTE)
      : 0;
  const remainingBusinessMinutes =
    elapsedBusinessMs > targetBusinessMs
      ? -overageBusinessMinutes
      : Math.floor((targetBusinessMs - elapsedBusinessMs) / MS_PER_MINUTE);

  const rawPercent = (elapsedBusinessMs / targetBusinessMs) * 100;
  const percentConsumed = Math.round(rawPercent * 100) / 100;

  const currentNorm = normalizeStatus(currentStatus);
  const isCompleted = slaStarted && stopSet.has(currentNorm);
  const isPaused = slaStarted && !isCompleted && pauseSet.has(currentNorm);
  const isBreached = slaStarted && elapsedBusinessMs > targetBusinessMs;
  const isAtRisk =
    slaStarted &&
    !isBreached &&
    !isCompleted &&
    percentConsumed >= policy.warningThresholdPercent;

  let state: SlaState;
  if (!slaStarted) {
    state = 'NOT_STARTED';
  } else if (isBreached) {
    state = 'BREACHED';
  } else if (isCompleted) {
    state = 'MET';
  } else if (isPaused) {
    state = 'PAUSED';
  } else if (isAtRisk) {
    state = 'AT_RISK';
  } else {
    state = 'ON_TRACK';
  }

  const timeInStatus: StatusDuration[] = Array.from(statusAccumulators.values()).map(
    (acc) => ({
      status: acc.displayName,
      calendarMinutes: Math.round(acc.calendarMs / MS_PER_MINUTE),
      businessMinutes: Math.round(acc.businessMs / MS_PER_MINUTE),
      entries: acc.entries,
      isPausedStatus: acc.isPausedStatus,
      isStopStatus: acc.isStopStatus
    })
  );

  return {
    issueKey: timeline.issueKey,
    projectKey: timeline.projectKey,
    issueType: timeline.issueType,
    summary: timeline.summary,
    policyId: policy.id,
    policyName: policy.name,
    currentStatus,
    state,
    elapsedBusinessMinutes,
    pausedBusinessMinutes,
    totalCalendarMinutes,
    targetBusinessMinutes: policy.targetBusinessMinutes,
    remainingBusinessMinutes,
    overageBusinessMinutes,
    percentConsumed,
    warningThresholdPercent: policy.warningThresholdPercent,
    isAtRisk,
    isBreached,
    isPaused,
    isCompleted,
    timeInStatus,
    evaluatedAt: evaluatedAtIso
  };
}

/**
 * Selects the highest-specificity SLA policy matching an issue.
 */
export function selectSlaPolicyForIssue(
  timeline: Pick<IssueTimeline, 'projectKey' | 'issueType' | 'priority'>,
  policies: SlaPolicy[]
): SlaPolicy | undefined {
  let bestPolicy: SlaPolicy | undefined;
  let bestScore = -1;

  for (const policy of policies) {
    let score = 0;
    if (policy.projectKey) {
      if (policy.projectKey.toUpperCase() !== timeline.projectKey.toUpperCase()) {
        continue;
      }
      score += 4;
    }
    if (policy.issueTypes && policy.issueTypes.length > 0) {
      const matched = policy.issueTypes.some(
        (t) => normalizeStatus(t) === normalizeStatus(timeline.issueType)
      );
      if (!matched) continue;
      score += 2;
    }
    if (policy.priorities && policy.priorities.length > 0) {
      if (
        !timeline.priority ||
        !policy.priorities.some(
          (p) => normalizeStatus(p) === normalizeStatus(timeline.priority ?? '')
        )
      ) {
        continue;
      }
      score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      bestPolicy = policy;
    }
  }

  return bestPolicy;
}

/**
 * Aggregates individual SLA evaluations into a Team SLA Summary + Bottleneck ranking.
 */
export function summarizeTeamSla(
  evaluations: SlaEvaluation[],
  evaluatedAt: string
): TeamSlaSummary {
  const counts: Record<SlaState, number> = {
    NOT_STARTED: 0,
    ON_TRACK: 0,
    PAUSED: 0,
    AT_RISK: 0,
    BREACHED: 0,
    MET: 0
  };

  let totalElapsed = 0;
  let breachedCount = 0;
  let atRiskCount = 0;

  const bottleneckMap = new Map<
    string,
    {
      status: string;
      totalBusinessMinutes: number;
      totalCalendarMinutes: number;
      issueCount: number;
    }
  >();

  for (const ev of evaluations) {
    counts[ev.state] += 1;
    totalElapsed += ev.elapsedBusinessMinutes;
    if (ev.isBreached) breachedCount += 1;
    if (ev.isAtRisk) atRiskCount += 1;

    for (const seg of ev.timeInStatus) {
      if (seg.isStopStatus) {
        continue;
      }
      const key = normalizeStatus(seg.status);
      const existing = bottleneckMap.get(key) ?? {
        status: seg.status,
        totalBusinessMinutes: 0,
        totalCalendarMinutes: 0,
        issueCount: 0
      };
      existing.totalBusinessMinutes += seg.businessMinutes;
      existing.totalCalendarMinutes += seg.calendarMinutes;
      existing.issueCount += 1;
      bottleneckMap.set(key, existing);
    }
  }

  const totalIssues = evaluations.length;
  const bottlenecks: StatusBottleneck[] = Array.from(bottleneckMap.values())
    .map((item) => ({
      ...item,
      avgBusinessMinutes:
        item.issueCount > 0
          ? Math.round(item.totalBusinessMinutes / item.issueCount)
          : 0
    }))
    .sort((a, b) => b.totalBusinessMinutes - a.totalBusinessMinutes);

  return {
    evaluatedAt,
    totalIssues,
    counts,
    breachRatePercent:
      totalIssues > 0 ? Math.round((breachedCount / totalIssues) * 10_000) / 100 : 0,
    atRiskRatePercent:
      totalIssues > 0 ? Math.round((atRiskCount / totalIssues) * 10_000) / 100 : 0,
    averageElapsedBusinessMinutes:
      totalIssues > 0 ? Math.round(totalElapsed / totalIssues) : 0,
    bottlenecks,
    evaluations
  };
}
