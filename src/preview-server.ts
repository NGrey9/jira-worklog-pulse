import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStandardBusinessCalendar } from './core/sla-engine.js';
import { DomainError } from './core/types.js';
import { StaticIdentityProvider } from './resolvers/authz.js';
import { PulseResolverService } from './resolvers/pulse-resolver.js';
import { InMemoryStorageAdapter } from './storage/memory-store.js';
import { PulseRepository } from './storage/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_ROOT = path.resolve(__dirname, '../static/ui');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
};

async function createSeededService(): Promise<PulseResolverService> {
  const store = new InMemoryStorageAdapter();
  const repo = new PulseRepository(store);

  const calendar = createStandardBusinessCalendar({
    id: 'cal-eu-berlin',
    name: 'EU Berlin Business Hours (09:00–17:00)',
    timeZone: 'Europe/Berlin',
    holidays: ['2026-12-25', '2026-12-26']
  });
  await repo.saveBusinessCalendar(calendar);

  await repo.saveSlaPolicy({
    id: 'sla-acme-priority',
    name: 'Client Delivery SLA (8 Business Hours)',
    projectKey: 'ACME',
    targetBusinessMinutes: 8 * 60,
    warningThresholdPercent: 80,
    pauseStatuses: ['Waiting for Customer', 'On Hold'],
    stopStatuses: ['Done', 'Resolved'],
    calendarId: 'cal-eu-berlin'
  });

  await repo.saveRateCard({
    id: 'rc-agency-2026',
    currency: 'USD',
    defaultHourlyRateCents: 12000,
    roleHourlyRateCents: {
      member: 11500,
      senior_engineer: 15000,
      manager: 17500,
      admin: 19000
    },
    projectOverridesCents: {
      ACME: {
        currency: 'USD',
        roleHourlyRateCents: {
          senior_engineer: 16000
        }
      },
      DACH: {
        currency: 'EUR',
        defaultHourlyRateCents: 13500
      }
    }
  });

  // Seed realistic Jira issue timelines
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();

  await repo.saveIssueTimeline({
    issueId: '10001',
    issueKey: 'ACME-101',
    projectKey: 'ACME',
    issueType: 'Story',
    epicKey: 'ACME-10',
    summary: 'OAuth SSO Migration for Enterprise Portal',
    createdAt: hoursAgo(30),
    initialStatus: 'In Progress',
    transitions: [
      {
        id: 'ch-1',
        timestamp: hoursAgo(22),
        fromStatus: 'In Progress',
        toStatus: 'In Review'
      },
      {
        id: 'ch-2',
        timestamp: hoursAgo(12),
        fromStatus: 'In Review',
        toStatus: 'Waiting for Customer'
      }
    ]
  });

  await repo.saveIssueTimeline({
    issueId: '10002',
    issueKey: 'ACME-102',
    projectKey: 'ACME',
    issueType: 'Bug',
    epicKey: 'ACME-10',
    summary: 'Fix Invoice Rounding on Multi-Currency Credit Notes',
    createdAt: hoursAgo(60),
    initialStatus: 'In Progress',
    transitions: [
      {
        id: 'ch-3',
        timestamp: hoursAgo(20),
        fromStatus: 'In Progress',
        toStatus: 'Code Review'
      }
    ]
  });

  await repo.saveIssueTimeline({
    issueId: '10003',
    issueKey: 'DACH-205',
    projectKey: 'DACH',
    issueType: 'Task',
    epicKey: 'DACH-20',
    summary: 'ZUGFeRD 2.3 Compliance Audit Support',
    createdAt: hoursAgo(6),
    initialStatus: 'In Progress',
    transitions: []
  });

  // Seed realistic worklogs
  const todayIso = now.toISOString();
  await repo.saveWorklog({
    id: 'wl-seed-1',
    issueKey: 'ACME-101',
    projectKey: 'ACME',
    epicKey: 'ACME-10',
    issueType: 'Story',
    userAccountId: 'acct-dev-1',
    userDisplayName: 'An Nguyen',
    billingRole: 'senior_engineer',
    startedAt: todayIso,
    durationMinutes: 150,
    billable: true,
    description: 'Implemented SAML assertion validator & integration tests',
    source: 'manual'
  });

  await repo.saveWorklog({
    id: 'wl-seed-2',
    issueKey: 'ACME-102',
    projectKey: 'ACME',
    epicKey: 'ACME-10',
    issueType: 'Bug',
    userAccountId: 'acct-dev-1',
    userDisplayName: 'An Nguyen',
    billingRole: 'senior_engineer',
    startedAt: todayIso,
    durationMinutes: 45,
    billable: false,
    description: 'Internal bug triage & root-cause review',
    source: 'manual'
  });

  await repo.saveWorklog({
    id: 'wl-seed-3',
    issueKey: 'DACH-205',
    projectKey: 'DACH',
    epicKey: 'DACH-20',
    issueType: 'Task',
    userAccountId: 'acct-mgr-1',
    userDisplayName: 'Minh Tran',
    billingRole: 'manager',
    startedAt: todayIso,
    durationMinutes: 120,
    billable: true,
    description: 'Client steering committee & compliance walkthrough',
    source: 'manual'
  });

  const identity = new StaticIdentityProvider(
    [
      {
        accountId: 'acct-dev-1',
        displayName: 'An Nguyen',
        role: 'member',
        billingRole: 'senior_engineer'
      },
      {
        accountId: 'acct-mgr-1',
        displayName: 'Minh Tran',
        role: 'manager',
        billingRole: 'manager'
      },
      {
        accountId: 'acct-admin-1',
        displayName: 'Linh Pham',
        role: 'admin',
        billingRole: 'admin'
      }
    ],
    repo
  );

  return new PulseResolverService({ repo, identityProvider: identity });
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function dispatchResolver(
  service: PulseResolverService,
  functionKey: string,
  payload: unknown,
  accountId: string
): Promise<unknown> {
  const ctx = { accountId };
  switch (functionKey) {
    case 'getAppMetadata':
      return service.getAppMetadata(ctx);
    case 'getIssuePulse':
      return service.getIssuePulse(payload as { issueKey?: string }, ctx);
    case 'toggleTimer':
      return service.toggleTimer(payload as never, ctx);
    case 'logWork':
      return service.logWork(payload as never, ctx);
    case 'getTimesheet':
      return service.getTimesheet(payload as never, ctx);
    case 'listTimesheets':
      return service.listTimesheets(payload as never, ctx);
    case 'submitTimesheet':
      return service.submitTimesheet(payload as never, ctx);
    case 'reviewTimesheet':
      return service.reviewTimesheet(payload as never, ctx);
    case 'getTeamSlaSummary':
      return service.getTeamSlaSummary(payload as never, ctx);
    case 'getBillingReport':
      return service.getBillingReport(payload as never, ctx);
    case 'exportBillingCsv':
      return service.exportBillingCsv(payload as never, ctx);
    case 'exportBillingJson':
      return service.exportBillingJson(payload as never, ctx);
    case 'exportSlaAuditCsv':
      return service.exportSlaAuditCsv(payload as never, ctx);
    default:
      throw new DomainError('UNKNOWN_RESOLVER', `Unknown resolver key "${functionKey}"`);
  }
}

/**
 * Resolves a requested URL pathname against `uiRoot`, blocking sibling-prefix path traversal,
 * parent directory traversal, null-byte injection, malformed encoding, and directory reads.
 */
export function resolveSafeStaticPath(
  uiRoot: string,
  requestPathname: string
): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPathname);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) {
    return null;
  }

  const normalizedRoot = path.resolve(uiRoot);
  const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const fullPath = path.resolve(normalizedRoot, relPath);
  const relative = path.relative(normalizedRoot, fullPath);

  if (
    relative === '' ||
    relative.startsWith('..') ||
    path.isAbsolute(relative)
  ) {
    return null;
  }

  if (!existsSync(fullPath)) {
    return null;
  }

  const stat = statSync(fullPath);
  if (!stat.isFile()) {
    return null;
  }

  return fullPath;
}

async function start(): Promise<void> {
  const service = await createSeededService();
  const port = Number(process.env['PORT'] ?? 4173);

  const server = createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);

      if (req.method === 'POST' && reqUrl.pathname === '/api/invoke') {
        const body = await readJsonBody(req);
        const functionKey = String(body['functionKey'] ?? '');
        const accountId = String(req.headers['x-pulse-actor'] ?? 'acct-dev-1');
        const result = await dispatchResolver(service, functionKey, body['payload'], accountId);
        sendJson(res, 200, { result });
        return;
      }

      const fullPath = resolveSafeStaticPath(UI_ROOT, reqUrl.pathname);
      if (!fullPath) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }

      const ext = path.extname(fullPath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      res.end(readFileSync(fullPath));
    } catch (err) {
      const status =
        err instanceof DomainError && err.code === 'AUTHORIZATION_ERROR'
          ? 403
          : err instanceof DomainError
            ? 400
            : 500;
      const message = err instanceof Error ? err.message : 'Internal Server Error';
      sendJson(res, status, { error: message });
    }
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`Worklog & SLA Pulse local preview running at http://127.0.0.1:${port}`);
  });
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  start().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
