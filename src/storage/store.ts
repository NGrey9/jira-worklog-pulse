import {
  type ActiveTimer,
  type BusinessCalendar,
  type IssueTimeline,
  type RateCard,
  type SlaPolicy,
  type Timesheet,
  type UserRole,
  type WorklogEntry
} from '../core/types.js';
import { createStandardBusinessCalendar } from '../core/sla-engine.js';

export interface StoredRecord<T> {
  key: string;
  value: T;
}

/**
 * Storage abstraction decoupling domain persistence from Atlassian Forge KVS,
 * enabling 100% deterministic local integration tests without external services.
 */
export interface StorageAdapter {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  queryByPrefix<T>(prefix: string): Promise<StoredRecord<T>[]>;
}

export const STORAGE_PREFIXES = {
  ISSUE_TIMELINE: 'issue_timeline:',
  WORKLOG: 'worklog:',
  TIMESHEET: 'timesheet:',
  ACTIVE_TIMER: 'active_timer:',
  SLA_POLICY: 'sla_policy:',
  CALENDAR: 'calendar:',
  RATE_CARD: 'config:rate_card',
  ROLE_BINDING: 'role_binding:'
} as const;

export const DEFAULT_SLA_POLICY: SlaPolicy = {
  id: 'default-standard-sla',
  name: 'Standard Resolution SLA (16 Business Hours)',
  targetBusinessMinutes: 16 * 60,
  warningThresholdPercent: 80,
  pauseStatuses: ['Waiting for Customer', 'On Hold', 'Blocked External'],
  stopStatuses: ['Done', 'Resolved', 'Closed'],
  calendarId: 'default-standard'
};

export const DEFAULT_RATE_CARD: RateCard = {
  id: 'default-rate-card',
  currency: 'USD',
  defaultHourlyRateCents: 10000,
  roleHourlyRateCents: {
    member: 10000,
    engineer: 12000,
    senior_engineer: 15000,
    qa: 9500,
    manager: 16500,
    admin: 17500
  }
};

export class PulseRepository {
  private readonly store: StorageAdapter;

  constructor(store: StorageAdapter) {
    this.store = store;
  }

  // --- Issue Timelines ---
  async getIssueTimeline(issueKey: string): Promise<IssueTimeline | undefined> {
    return this.store.get<IssueTimeline>(
      `${STORAGE_PREFIXES.ISSUE_TIMELINE}${issueKey.toUpperCase()}`
    );
  }

  async saveIssueTimeline(timeline: IssueTimeline): Promise<void> {
    await this.store.set(
      `${STORAGE_PREFIXES.ISSUE_TIMELINE}${timeline.issueKey.toUpperCase()}`,
      timeline
    );
  }

  async listIssueTimelines(projectKey?: string): Promise<IssueTimeline[]> {
    const records = await this.store.queryByPrefix<IssueTimeline>(
      STORAGE_PREFIXES.ISSUE_TIMELINE
    );
    const items = records.map((r) => r.value);
    if (!projectKey) {
      return items;
    }
    const upper = projectKey.toUpperCase();
    return items.filter((t) => t.projectKey.toUpperCase() === upper);
  }

  // --- Worklogs ---
  async getWorklog(id: string): Promise<WorklogEntry | undefined> {
    return this.store.get<WorklogEntry>(`${STORAGE_PREFIXES.WORKLOG}${id}`);
  }

  async saveWorklog(entry: WorklogEntry): Promise<void> {
    await this.store.set(`${STORAGE_PREFIXES.WORKLOG}${entry.id}`, entry);
  }

  async deleteWorklog(id: string): Promise<void> {
    await this.store.delete(`${STORAGE_PREFIXES.WORKLOG}${id}`);
  }

  async listWorklogs(filters?: {
    projectKey?: string;
    issueKey?: string;
    userAccountId?: string;
    periodStart?: string;
    periodEnd?: string;
  }): Promise<WorklogEntry[]> {
    const records = await this.store.queryByPrefix<WorklogEntry>(STORAGE_PREFIXES.WORKLOG);
    let items = records.map((r) => r.value);

    if (filters?.projectKey) {
      const upper = filters.projectKey.toUpperCase();
      items = items.filter((w) => w.projectKey.toUpperCase() === upper);
    }
    if (filters?.issueKey) {
      const upper = filters.issueKey.toUpperCase();
      items = items.filter((w) => w.issueKey.toUpperCase() === upper);
    }
    if (filters?.userAccountId) {
      items = items.filter((w) => w.userAccountId === filters.userAccountId);
    }
    if (filters?.periodStart) {
      const start = filters.periodStart;
      items = items.filter((w) => w.startedAt.slice(0, 10) >= start);
    }
    if (filters?.periodEnd) {
      const end = filters.periodEnd;
      items = items.filter((w) => w.startedAt.slice(0, 10) <= end);
    }

    return items.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  }

  // --- Active Timers ---
  private timerKey(userAccountId: string, issueKey: string): string {
    return `${STORAGE_PREFIXES.ACTIVE_TIMER}${userAccountId}:${issueKey.toUpperCase()}`;
  }

  async getActiveTimer(
    userAccountId: string,
    issueKey: string
  ): Promise<ActiveTimer | undefined> {
    return this.store.get<ActiveTimer>(this.timerKey(userAccountId, issueKey));
  }

  async saveActiveTimer(timer: ActiveTimer): Promise<void> {
    await this.store.set(this.timerKey(timer.userAccountId, timer.issueKey), timer);
  }

  async deleteActiveTimer(userAccountId: string, issueKey: string): Promise<void> {
    await this.store.delete(this.timerKey(userAccountId, issueKey));
  }

  async listActiveTimersForIssue(issueKey: string): Promise<ActiveTimer[]> {
    const records = await this.store.queryByPrefix<ActiveTimer>(
      STORAGE_PREFIXES.ACTIVE_TIMER
    );
    const upper = issueKey.toUpperCase();
    return records
      .map((r) => r.value)
      .filter((t) => t.issueKey.toUpperCase() === upper);
  }

  // --- Timesheets ---
  async getTimesheet(id: string): Promise<Timesheet | undefined> {
    return this.store.get<Timesheet>(`${STORAGE_PREFIXES.TIMESHEET}${id}`);
  }

  async saveTimesheet(timesheet: Timesheet): Promise<void> {
    await this.store.set(`${STORAGE_PREFIXES.TIMESHEET}${timesheet.id}`, timesheet);
  }

  async listTimesheets(userAccountId?: string): Promise<Timesheet[]> {
    const records = await this.store.queryByPrefix<Timesheet>(STORAGE_PREFIXES.TIMESHEET);
    const items = records.map((r) => r.value);
    if (!userAccountId) {
      return items.sort((a, b) => b.periodStart.localeCompare(a.periodStart));
    }
    return items
      .filter((t) => t.userAccountId === userAccountId)
      .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
  }

  // --- SLA Policies & Business Calendars ---
  async saveSlaPolicy(policy: SlaPolicy): Promise<void> {
    await this.store.set(`${STORAGE_PREFIXES.SLA_POLICY}${policy.id}`, policy);
  }

  async listSlaPolicies(): Promise<SlaPolicy[]> {
    const records = await this.store.queryByPrefix<SlaPolicy>(STORAGE_PREFIXES.SLA_POLICY);
    if (records.length === 0) {
      return [DEFAULT_SLA_POLICY];
    }
    return records.map((r) => r.value);
  }

  async getBusinessCalendar(id: string): Promise<BusinessCalendar> {
    const existing = await this.store.get<BusinessCalendar>(
      `${STORAGE_PREFIXES.CALENDAR}${id}`
    );
    if (existing) {
      return existing;
    }
    return createStandardBusinessCalendar({ id });
  }

  async saveBusinessCalendar(calendar: BusinessCalendar): Promise<void> {
    await this.store.set(`${STORAGE_PREFIXES.CALENDAR}${calendar.id}`, calendar);
  }

  async listBusinessCalendars(): Promise<BusinessCalendar[]> {
    const records = await this.store.queryByPrefix<BusinessCalendar>(
      STORAGE_PREFIXES.CALENDAR
    );
    if (records.length === 0) {
      return [createStandardBusinessCalendar()];
    }
    return records.map((r) => r.value);
  }

  // --- Rate Card ---
  async getRateCard(): Promise<RateCard> {
    const existing = await this.store.get<RateCard>(STORAGE_PREFIXES.RATE_CARD);
    return existing ?? DEFAULT_RATE_CARD;
  }

  async saveRateCard(rateCard: RateCard): Promise<void> {
    await this.store.set(STORAGE_PREFIXES.RATE_CARD, rateCard);
  }

  // --- App-level Role Bindings ---
  async getUserRoleBinding(accountId: string): Promise<UserRole | undefined> {
    return this.store.get<UserRole>(`${STORAGE_PREFIXES.ROLE_BINDING}${accountId}`);
  }

  async setUserRoleBinding(accountId: string, role: UserRole): Promise<void> {
    await this.store.set(`${STORAGE_PREFIXES.ROLE_BINDING}${accountId}`, role);
  }
}
