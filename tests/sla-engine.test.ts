import { describe, expect, it } from 'vitest';
import {
  calculateBusinessMinutes,
  createStandardBusinessCalendar,
  evaluateIssueSla,
  replayJiraChangelog,
  selectSlaPolicyForIssue,
  summarizeTeamSla
} from '../src/core/sla-engine.js';
import {
  type BusinessCalendar,
  type IssueTimeline,
  type JiraChangelogHistory,
  type SlaPolicy,
  ValidationError
} from '../src/core/types.js';

describe('Business-Hours & Time-in-Status SLA Engine', () => {
  const utcCalendar: BusinessCalendar = createStandardBusinessCalendar({
    id: 'cal-utc',
    timeZone: 'UTC',
    holidays: ['2026-05-01'] // Friday holiday
  });

  const basePolicy: SlaPolicy = {
    id: 'pol-standard',
    name: 'Standard 8h SLA',
    targetBusinessMinutes: 480,
    warningThresholdPercent: 80,
    pauseStatuses: ['Waiting for Customer', 'On Hold'],
    stopStatuses: ['Done', 'Resolved'],
    calendarId: 'cal-utc'
  };

  it('computes minute-accurate business hours across weekends and custom holidays', () => {
    // Thu 2026-04-30 16:00 UTC -> Mon 2026-05-04 10:30 UTC
    // Thu 16:00-17:00 = 60m
    // Fri 2026-05-01 = Holiday (0m)
    // Sat/Sun 05-02, 05-03 = Weekend (0m)
    // Mon 2026-05-04 09:00-10:30 = 90m
    // Total = 150m
    const mins = calculateBusinessMinutes(
      '2026-04-30T16:00:00Z',
      '2026-05-04T10:30:00Z',
      utcCalendar
    );
    expect(mins).toBe(150);
  });

  it('handles IANA timezones accurately (Asia/Ho_Chi_Minh UTC+7)', () => {
    const vnCalendar = createStandardBusinessCalendar({
      id: 'cal-vn',
      timeZone: 'Asia/Ho_Chi_Minh',
      workdays: {
        1: { startMinute: 8 * 60 + 30, endMinute: 17 * 60 + 30 },
        2: { startMinute: 8 * 60 + 30, endMinute: 17 * 60 + 30 },
        3: { startMinute: 8 * 60 + 30, endMinute: 17 * 60 + 30 },
        4: { startMinute: 8 * 60 + 30, endMinute: 17 * 60 + 30 },
        5: { startMinute: 8 * 60 + 30, endMinute: 17 * 60 + 30 }
      },
      holidays: ['2026-09-02'] // Vietnam National Day (Wednesday)
    });

    // Tue 2026-09-01 16:45 +07:00 (09:45Z) -> Thu 2026-09-03 09:15 +07:00 (02:15Z)
    // Tue 16:45-17:30 = 45m, Wed holiday = 0m, Thu 08:30-09:15 = 45m => 90m
    const mins = calculateBusinessMinutes(
      '2026-09-01T09:45:00Z',
      '2026-09-03T02:15:00Z',
      vnCalendar
    );
    expect(mins).toBe(90);
  });

  it('handles IANA Daylight Saving Time transitions (America/New_York spring forward & fall back)', () => {
    const nyCalendar = createStandardBusinessCalendar({
      id: 'cal-ny',
      timeZone: 'America/New_York'
    });

    // US Spring Forward 2026: Sun 2026-03-08 (EST -05:00 -> EDT -04:00)
    // Fri 2026-03-06 16:00 EST (21:00Z) -> Mon 2026-03-09 10:00 EDT (14:00Z)
    // Fri 16:00-17:00 = 60m, Mon 09:00-10:00 = 60m => 120m
    const springMins = calculateBusinessMinutes(
      '2026-03-06T21:00:00Z',
      '2026-03-09T14:00:00Z',
      nyCalendar
    );
    expect(springMins).toBe(120);

    // US Fall Back 2026: Sun 2026-11-01 (EDT -04:00 -> EST -05:00)
    // Fri 2026-10-30 16:30 EDT (20:30Z) -> Mon 2026-11-02 09:45 EST (14:45Z)
    // Fri 16:30-17:00 = 30m, Mon 09:00-09:45 = 45m => 75m
    const fallMins = calculateBusinessMinutes(
      '2026-10-30T20:30:00Z',
      '2026-11-02T14:45:00Z',
      nyCalendar
    );
    expect(fallMins).toBe(75);
  });

  it('pauses SLA clock in Waiting for Customer and excludes paused business time from SLA budget', () => {
    const timeline: IssueTimeline = {
      issueId: '100',
      issueKey: 'SUP-1',
      projectKey: 'SUP',
      issueType: 'Incident',
      createdAt: '2026-05-04T09:00:00Z', // Mon 09:00
      initialStatus: 'In Progress',
      transitions: [
        {
          id: 't1',
          timestamp: '2026-05-04T11:00:00Z', // 120m In Progress
          fromStatus: 'In Progress',
          toStatus: 'Waiting for Customer'
        },
        {
          id: 't2',
          timestamp: '2026-05-04T15:00:00Z', // 240m paused
          fromStatus: 'Waiting for Customer',
          toStatus: 'In Progress'
        }
      ]
    };

    // Evaluated at Mon 16:00: +60m In Progress => total active = 180m, paused = 240m
    const evaluation = evaluateIssueSla(
      timeline,
      basePolicy,
      utcCalendar,
      '2026-05-04T16:00:00Z'
    );

    expect(evaluation.state).toBe('ON_TRACK');
    expect(evaluation.elapsedBusinessMinutes).toBe(180);
    expect(evaluation.pausedBusinessMinutes).toBe(240);
    expect(evaluation.remainingBusinessMinutes).toBe(300);
    expect(evaluation.isBreached).toBe(false);
    expect(evaluation.isAtRisk).toBe(false);

    const waitingSeg = evaluation.timeInStatus.find(
      (s) => s.status === 'Waiting for Customer'
    );
    expect(waitingSeg?.businessMinutes).toBe(240);
    expect(waitingSeg?.isPausedStatus).toBe(true);

    const inProgSeg = evaluation.timeInStatus.find((s) => s.status === 'In Progress');
    expect(inProgSeg?.businessMinutes).toBe(180);
    expect(inProgSeg?.entries).toBe(2);
  });

  it('enforces exact At Risk (>=80%) and Breached (>100%) threshold boundaries', () => {
    const policy100m: SlaPolicy = {
      ...basePolicy,
      targetBusinessMinutes: 100,
      warningThresholdPercent: 80
    };

    const timeline: IssueTimeline = {
      issueId: '101',
      issueKey: 'SUP-2',
      projectKey: 'SUP',
      issueType: 'Bug',
      createdAt: '2026-05-04T09:00:00Z',
      initialStatus: 'In Progress',
      transitions: []
    };

    // 79m -> 79% ON_TRACK
    const at79 = evaluateIssueSla(timeline, policy100m, utcCalendar, '2026-05-04T10:19:00Z');
    expect(at79.state).toBe('ON_TRACK');
    expect(at79.isAtRisk).toBe(false);
    expect(at79.isBreached).toBe(false);

    // 80m -> 80% AT_RISK
    const at80 = evaluateIssueSla(timeline, policy100m, utcCalendar, '2026-05-04T10:20:00Z');
    expect(at80.state).toBe('AT_RISK');
    expect(at80.isAtRisk).toBe(true);
    expect(at80.isBreached).toBe(false);

    // 100m -> 100.00% still AT_RISK (NOT breached since breached is strictly >100%)
    const at100 = evaluateIssueSla(timeline, policy100m, utcCalendar, '2026-05-04T10:40:00Z');
    expect(at100.state).toBe('AT_RISK');
    expect(at100.percentConsumed).toBe(100);
    expect(at100.isBreached).toBe(false);

    // 101m -> 101.00% BREACHED
    const at101 = evaluateIssueSla(timeline, policy100m, utcCalendar, '2026-05-04T10:41:00Z');
    expect(at101.state).toBe('BREACHED');
    expect(at101.isBreached).toBe(true);
    expect(at101.isAtRisk).toBe(false);
    expect(at101.overageBusinessMinutes).toBe(1);
    expect(at101.remainingBusinessMinutes).toBe(-1);
  });

  it('freezes clock when reaching Done (MET) and resumes if reopened', () => {
    const timeline: IssueTimeline = {
      issueId: '102',
      issueKey: 'SUP-3',
      projectKey: 'SUP',
      issueType: 'Task',
      createdAt: '2026-05-04T09:00:00Z',
      initialStatus: 'In Progress',
      transitions: [
        {
          id: 'c1',
          timestamp: '2026-05-04T10:30:00Z', // 90m active -> Done
          fromStatus: 'In Progress',
          toStatus: 'Done'
        }
      ]
    };

    const whenDone = evaluateIssueSla(
      timeline,
      basePolicy,
      utcCalendar,
      '2026-05-05T16:00:00Z' // Much later, still frozen at 90m
    );
    expect(whenDone.state).toBe('MET');
    expect(whenDone.isCompleted).toBe(true);
    expect(whenDone.elapsedBusinessMinutes).toBe(90);

    // Reopen on Tue 2026-05-05 10:00 -> evaluated Tue 12:00 (+120m => 210m)
    timeline.transitions.push({
      id: 'c2',
      timestamp: '2026-05-05T10:00:00Z',
      fromStatus: 'Done',
      toStatus: 'In Progress'
    });
    const afterReopen = evaluateIssueSla(
      timeline,
      basePolicy,
      utcCalendar,
      '2026-05-05T12:00:00Z'
    );
    expect(afterReopen.state).toBe('ON_TRACK');
    expect(afterReopen.isCompleted).toBe(false);
    expect(afterReopen.elapsedBusinessMinutes).toBe(210);
  });

  it('replays unsorted and duplicate Jira changelog histories cleanly', () => {
    const histories: JiraChangelogHistory[] = [
      // Out of order: second transition first
      {
        id: 'hist-2',
        created: '2026-05-04T13:00:00Z',
        author: { accountId: 'u2' },
        items: [
          {
            fieldId: 'status',
            fromString: 'In Progress',
            toString: 'Code Review'
          }
        ]
      },
      // Non-status field change (must be ignored)
      {
        id: 'hist-99',
        created: '2026-05-04T11:00:00Z',
        items: [
          {
            fieldId: 'assignee',
            fromString: 'Alice',
            toString: 'Bob'
          }
        ]
      },
      // Earliest transition
      {
        id: 'hist-1',
        created: '2026-05-04T10:00:00Z',
        author: { accountId: 'u1' },
        items: [
          {
            fieldId: 'status',
            fromString: 'To Do',
            toString: 'In Progress'
          }
        ]
      },
      // Exact duplicate delivery of hist-2
      {
        id: 'hist-2',
        created: '2026-05-04T13:00:00Z',
        items: [
          {
            fieldId: 'status',
            fromString: 'In Progress',
            toString: 'Code Review'
          }
        ]
      }
    ];

    const timeline = replayJiraChangelog({
      issueId: '501',
      issueKey: 'ENG-501',
      projectKey: 'ENG',
      issueType: 'Story',
      createdAt: '2026-05-04T09:00:00Z',
      currentStatus: 'Code Review',
      histories
    });

    expect(timeline.initialStatus).toBe('To Do');
    expect(timeline.transitions).toHaveLength(2);
    expect(timeline.transitions[0]?.toStatus).toBe('In Progress');
    expect(timeline.transitions[1]?.toStatus).toBe('Code Review');

    const ev = evaluateIssueSla(
      timeline,
      basePolicy,
      utcCalendar,
      '2026-05-04T15:00:00Z'
    );
    expect(ev.elapsedBusinessMinutes).toBe(360); // 09:00..15:00 = 6h
    expect(ev.timeInStatus.find((s) => s.status === 'To Do')?.businessMinutes).toBe(60);
    expect(ev.timeInStatus.find((s) => s.status === 'In Progress')?.businessMinutes).toBe(180);
    expect(ev.timeInStatus.find((s) => s.status === 'Code Review')?.businessMinutes).toBe(120);
  });

  it('selects most specific SLA policy and summarizes team bottlenecks', () => {
    const generic: SlaPolicy = { ...basePolicy, id: 'generic' };
    const projectBug: SlaPolicy = {
      ...basePolicy,
      id: 'acme-bug',
      projectKey: 'ACME',
      issueTypes: ['Bug'],
      targetBusinessMinutes: 120
    };

    const chosen = selectSlaPolicyForIssue(
      { projectKey: 'ACME', issueType: 'Bug' },
      [generic, projectBug]
    );
    expect(chosen?.id).toBe('acme-bug');

    const ev1 = evaluateIssueSla(
      {
        issueId: '1',
        issueKey: 'ACME-1',
        projectKey: 'ACME',
        issueType: 'Bug',
        createdAt: '2026-05-04T09:00:00Z',
        initialStatus: 'Code Review',
        transitions: []
      },
      projectBug,
      utcCalendar,
      '2026-05-04T12:00:00Z' // 180m > 120m -> BREACHED
    );

    const summary = summarizeTeamSla([ev1], '2026-05-04T12:00:00Z');
    expect(summary.totalIssues).toBe(1);
    expect(summary.counts.BREACHED).toBe(1);
    expect(summary.breachRatePercent).toBe(100);
    expect(summary.bottlenecks[0]?.status).toBe('Code Review');
  });

  it('supports startStatuses (NOT_STARTED until entry), weekend creation, and sub-minute breach ceiling', () => {
    const gatedPolicy: SlaPolicy = {
      ...basePolicy,
      id: 'pol-gated',
      targetBusinessMinutes: 60,
      startStatuses: ['In Progress']
    };

    const weekendIssue: IssueTimeline = {
      issueId: '200',
      issueKey: 'SUP-200',
      projectKey: 'SUP',
      issueType: 'Story',
      createdAt: '2026-05-02T14:00:00Z', // Saturday
      initialStatus: 'Backlog',
      transitions: []
    };

    const beforeStart = evaluateIssueSla(
      weekendIssue,
      gatedPolicy,
      utcCalendar,
      '2026-05-04T11:00:00Z' // Monday 11:00, still Backlog
    );
    expect(beforeStart.state).toBe('NOT_STARTED');
    expect(beforeStart.elapsedBusinessMinutes).toBe(0);

    // Moves to In Progress Mon 11:00 -> evaluated Mon 12:00:01 (1 second over 60m target!)
    weekendIssue.transitions.push({
      id: 'start-1',
      timestamp: '2026-05-04T11:00:00Z',
      fromStatus: 'Backlog',
      toStatus: 'In Progress'
    });
    const oneSecondOver = evaluateIssueSla(
      weekendIssue,
      gatedPolicy,
      utcCalendar,
      '2026-05-04T12:00:01Z'
    );
    expect(oneSecondOver.state).toBe('BREACHED');
    expect(oneSecondOver.isBreached).toBe(true);
    expect(oneSecondOver.overageBusinessMinutes).toBe(1);
    expect(oneSecondOver.remainingBusinessMinutes).toBe(-1);
  });

  it('rejects invalid IANA timezones', () => {
    const badCal = createStandardBusinessCalendar({ timeZone: 'Mars/Olympus_Mons' });
    expect(() =>
      calculateBusinessMinutes('2026-05-04T09:00:00Z', '2026-05-04T10:00:00Z', badCal)
    ).toThrow(ValidationError);
  });
});
