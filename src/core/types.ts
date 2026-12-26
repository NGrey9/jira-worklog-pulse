export type CurrencyCode = 'USD' | 'EUR' | 'GBP';

export type UserRole = 'member' | 'manager' | 'admin';

export type WeekdayNumber = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface DailyWorkingHours {
  /** Minutes from local midnight (0..1439), e.g. 540 = 09:00 */
  startMinute: number;
  /** Minutes from local midnight (1..1440), e.g. 1050 = 17:30 */
  endMinute: number;
}

export interface BusinessCalendar {
  id: string;
  name: string;
  /** IANA timezone identifier, e.g. "Asia/Ho_Chi_Minh", "Europe/Berlin", "America/New_York" */
  timeZone: string;
  /** Map of JS weekday (0=Sunday .. 6=Saturday) to daily working hours. Omitted days are non-working. */
  workdays: Partial<Record<WeekdayNumber, DailyWorkingHours>>;
  /** Local dates in YYYY-MM-DD format excluded as holidays */
  holidays: string[];
}

export interface SlaPolicy {
  id: string;
  name: string;
  projectKey?: string;
  issueTypes?: string[];
  priorities?: string[];
  /** Target SLA threshold in business minutes (> 0) */
  targetBusinessMinutes: number;
  /** Percentage threshold at which SLA becomes AT_RISK (default 80) */
  warningThresholdPercent: number;
  /** Optional statuses that start the SLA clock; empty/omitted starts at issue creation */
  startStatuses?: string[];
  /** Statuses during which the SLA clock is paused (e.g. "Waiting for Customer") */
  pauseStatuses: string[];
  /** Terminal statuses that stop the SLA clock (e.g. "Done", "Resolved") */
  stopStatuses: string[];
  calendarId: string;
}

export interface StatusTransition {
  /** Jira changelog ID used for idempotent deduplication */
  id?: string;
  /** ISO-8601 UTC timestamp */
  timestamp: string;
  fromStatus: string | null;
  toStatus: string;
  actorAccountId?: string;
}

export interface JiraChangelogItem {
  field?: string;
  fieldId?: string;
  fieldtype?: string;
  from?: string | null;
  fromString?: string | null;
  to?: string | null;
  toString?: string | null;
}

export interface JiraChangelogHistory {
  id: string;
  created: string;
  author?: {
    accountId?: string;
    displayName?: string;
  };
  items: JiraChangelogItem[];
}

export interface IssueTimeline {
  issueId: string;
  issueKey: string;
  projectKey: string;
  issueType: string;
  priority?: string;
  summary?: string;
  epicKey?: string;
  createdAt: string;
  initialStatus: string;
  transitions: StatusTransition[];
}

export interface StatusDuration {
  status: string;
  calendarMinutes: number;
  businessMinutes: number;
  entries: number;
  isPausedStatus: boolean;
  isStopStatus: boolean;
}

export type SlaState =
  | 'NOT_STARTED'
  | 'ON_TRACK'
  | 'PAUSED'
  | 'AT_RISK'
  | 'BREACHED'
  | 'MET';

export interface SlaEvaluation {
  issueKey: string;
  projectKey: string;
  issueType: string;
  summary?: string;
  policyId: string;
  policyName: string;
  currentStatus: string;
  state: SlaState;
  elapsedBusinessMinutes: number;
  pausedBusinessMinutes: number;
  totalCalendarMinutes: number;
  targetBusinessMinutes: number;
  remainingBusinessMinutes: number;
  overageBusinessMinutes: number;
  percentConsumed: number;
  warningThresholdPercent: number;
  isAtRisk: boolean;
  isBreached: boolean;
  isPaused: boolean;
  isCompleted: boolean;
  timeInStatus: StatusDuration[];
  evaluatedAt: string;
}

export interface StatusBottleneck {
  status: string;
  totalBusinessMinutes: number;
  totalCalendarMinutes: number;
  issueCount: number;
  avgBusinessMinutes: number;
}

export interface TeamSlaSummary {
  evaluatedAt: string;
  totalIssues: number;
  counts: Record<SlaState, number>;
  breachRatePercent: number;
  atRiskRatePercent: number;
  averageElapsedBusinessMinutes: number;
  bottlenecks: StatusBottleneck[];
  evaluations: SlaEvaluation[];
}

export interface ProjectRateOverride {
  currency?: CurrencyCode;
  defaultHourlyRateCents?: number;
  roleHourlyRateCents?: Record<string, number>;
  userOverridesCents?: Record<string, number>;
}

export interface RateCard {
  id: string;
  currency: CurrencyCode;
  /** Integer minor currency units per hour (e.g. 12000 = $120.00/hr) */
  defaultHourlyRateCents: number;
  roleHourlyRateCents: Record<string, number>;
  userOverridesCents?: Record<string, number>;
  projectOverridesCents?: Record<string, ProjectRateOverride>;
  updatedAt?: string;
  updatedBy?: string;
}

export type WorklogSource = 'manual' | 'timer' | 'auto-transition';

export interface WorklogEntry {
  id: string;
  issueKey: string;
  projectKey: string;
  epicKey?: string;
  issueType: string;
  userAccountId: string;
  userDisplayName: string;
  billingRole: string;
  /** ISO-8601 UTC timestamp when work started */
  startedAt: string;
  /** Duration in positive integer minutes */
  durationMinutes: number;
  billable: boolean;
  description: string;
  timesheetId?: string;
  source: WorklogSource;
}

export type RateResolutionSource =
  | 'non-billable'
  | 'project-user-override'
  | 'project-role-override'
  | 'project-default'
  | 'user-override'
  | 'role-default'
  | 'global-default';

export interface RatedWorklogEntry extends WorklogEntry {
  hourlyRateCents: number;
  amountCents: number;
  currency: CurrencyCode;
  rateSource: RateResolutionSource;
}

export type BillingGroupDimension =
  | 'project'
  | 'epic'
  | 'user'
  | 'issueType'
  | 'billable';

export interface BillingGroupSummary {
  dimension: BillingGroupDimension;
  groupKey: string;
  label: string;
  currency: CurrencyCode;
  entryCount: number;
  totalMinutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  totalAmountCents: number;
}

export interface CurrencyTotals {
  currency: CurrencyCode;
  entryCount: number;
  totalMinutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  totalAmountCents: number;
}

export interface BillingReport {
  generatedAt: string;
  entries: RatedWorklogEntry[];
  totalsByCurrency: Record<CurrencyCode, CurrencyTotals>;
  byProject: BillingGroupSummary[];
  byEpic: BillingGroupSummary[];
  byUser: BillingGroupSummary[];
  byIssueType: BillingGroupSummary[];
  byBillable: BillingGroupSummary[];
}

export type TimesheetStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';

export type TimesheetPeriodType = 'WEEKLY' | 'MONTHLY';

export type ApprovalAuditAction =
  | 'CREATED'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'REOPENED';

export interface ApprovalAuditEvent {
  timestamp: string;
  action: ApprovalAuditAction;
  actorAccountId: string;
  actorRole: UserRole;
  comment?: string;
}

export interface Timesheet {
  id: string;
  userAccountId: string;
  userDisplayName: string;
  periodType: TimesheetPeriodType;
  /** YYYY-MM-DD inclusive start */
  periodStart: string;
  /** YYYY-MM-DD inclusive end */
  periodEnd: string;
  status: TimesheetStatus;
  /** Locked when SUBMITTED or APPROVED */
  locked: boolean;
  worklogIds: string[];
  totalMinutes: number;
  billableMinutes: number;
  nonBillableMinutes: number;
  totalAmountCents: number;
  currency: CurrencyCode;
  /** Exact per-currency integer-cent totals so mixed-currency timesheets never conflate USD/EUR/GBP */
  totalsByCurrency: Partial<Record<CurrencyCode, number>>;
  submittedAt?: string;
  reviewedAt?: string;
  reviewerAccountId?: string;
  rejectionReason?: string;
  auditTrail: ApprovalAuditEvent[];
}

export interface ActorContext {
  accountId: string;
  displayName: string;
  role: UserRole;
  billingRole?: string;
}

export interface ActiveTimer {
  issueKey: string;
  projectKey: string;
  issueType: string;
  epicKey?: string;
  userAccountId: string;
  userDisplayName: string;
  billingRole: string;
  startedAt: string;
  billable: boolean;
  description: string;
}

export class DomainError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ValidationError extends DomainError {
  constructor(message: string) {
    super('VALIDATION_ERROR', message);
  }
}

export class AuthorizationError extends DomainError {
  constructor(message: string) {
    super('AUTHORIZATION_ERROR', message);
  }
}

export class TimesheetStateError extends DomainError {
  constructor(message: string) {
    super('TIMESHEET_STATE_ERROR', message);
  }
}

export class TimesheetLockedError extends DomainError {
  constructor(message: string) {
    super('TIMESHEET_LOCKED', message);
  }
}
