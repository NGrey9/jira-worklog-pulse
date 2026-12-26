# Security Policy

## Supported Versions

Security patches are actively maintained for the current `1.x` release line:

| Version | Supported |
| :--- | :---: |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a Vulnerability

Please **do not** disclose security vulnerabilities publicly in GitHub Issues, Discussions, or Pull Requests before coordinated triage is complete.

Report vulnerabilities privately through either channel:

1. **GitHub Private Vulnerability Reporting (Preferred):**
   [https://github.com/NGrey9/jira-worklog-pulse/security/advisories/new](https://github.com/NGrey9/jira-worklog-pulse/security/advisories/new)
2. **Direct Maintainer Security Email:**
   `nguyennhanqng123@gmail.com` (subject prefix: `[Jira Worklog Pulse Security]`)

Please include:
- Affected component (`manifest.yml`, `src/core/`, `src/resolvers/`, `src/storage/`, `src/triggers/`, `src/preview-server.ts`, `static/ui/`, or `docs/`) and version/commit SHA.
- Concrete reproduction steps, minimal payload or Jira changelog fixture, and observed vs. expected behavior.
- Potential security impact (e.g., unintended external data egress, Forge permission escalation, timesheet self-approval bypass, locked-period mutation, CSV formula injection, XSS in Custom UI, or path traversal in local preview mode).

## Response & Remediation SLA

We follow coordinated vulnerability disclosure practices aligned with OpenSSF recommendations and Atlassian Marketplace security expectations:

- **Initial Acknowledgement:** Within **48 hours** of report receipt.
- **Triage & Severity Classification:** Within **5 business days**, including confirmation of reproducibility and target remediation milestone.
- **Critical / Actively Exploited Issues:** Prioritized for emergency patch and mitigation guidance within **24–72 hours**.
- **Standard Coordinated Disclosure Window:** **90 calendar days** from initial report, or earlier upon mutual agreement once a verified fix and regression test are published.
- **Credit:** Reporters are credited in `CHANGELOG.md` and GitHub Security Advisories unless anonymity is requested.

## Security Architecture & Operational Boundaries

Jira Worklog Pulse is architected for Atlassian's **Runs on Atlassian** (Zero Data Egress) standard and enforces the following automated security invariants:

- **Zero External Data Egress (`manifest.yml`, `src/core/manifest-validator.ts`, `scripts/verify-manifest.mjs`):** Declares zero `permissions.external`, zero `remotes`, zero `providers`, and zero `connectModules`. Production backend modules contain zero `fetch()` calls, zero HTTP client imports, and zero external URLs. Static Custom UI and icon resources are 100% locally bundled.
- **Least-Privilege Forge Scopes (`manifest.yml`):** Requests only `read:jira-work`, `read:jira-user`, and `storage:app`. All persisted timelines, worklogs, timesheets, rate cards, and SLA policies remain tenant-isolated inside Atlassian `@forge/kvs`, automatically inheriting the customer's Jira Cloud Data Residency realm.
- **Fail-Closed Identity & RBAC (`src/resolvers/authz.ts`, `src/resolvers/pulse-resolver.ts`):** Resolves the caller strictly from Forge's trusted `context.accountId` and checks Jira permissions via internal `asUser().requestJira(...)`, failing closed to `'member'` on lookup failure. Admin-only operations (`upsertRateCard`, `upsertSlaPolicy`, `upsertBusinessCalendar`, `assignUserRole`) enforce explicit `admin` role checks, and `logWork` rejects payload `userAccountId` spoofing.
- **SOX Segregation of Duties & Period Locking (`src/core/worklog-engine.ts`):** Strictly blocks self-approval and self-rejection of timesheets even for `manager` and `admin` roles, and immutably locks `SUBMITTED` and `APPROVED` periods against new worklog mutations or auto-timer writes.
- **Export & UI Hygiene (`src/core/exporter.ts`, `static/ui/app.js`, `src/preview-server.ts`):** Neutralizes OWASP CWE-1236 CSV Formula Injection payloads (`=`, `+`, `-`, `@`, `\t`, `\r`, and leading-whitespace bypasses), seals JSON audit packs with deterministic SHA-256 hashes, renders Custom UI strictly via DOM `textContent` with no raw HTML string injection, and blocks sibling-prefix/parent path traversal and null bytes in the local preview server.
