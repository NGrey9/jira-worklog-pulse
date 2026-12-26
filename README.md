# Jira Worklog Pulse (`Worklog & SLA Pulse`)

**Atlassian Marketplace Forge App (*"Runs on Atlassian"* — Zero Data Egress)** for Jira Cloud: **Business-Hours Time-in-Status SLA Analytics**, **Billable Timesheet Approvals**, and **Formula-Safe Client Billing Exports** — running 100% inside Atlassian's serverless Forge runtime and `@forge/kvs` with zero external servers.

- **Live v1.1.0 Agency Billable Leakage & Retainer Burn Workbench:** [https://ngrey9.github.io/jira-worklog-pulse/](https://ngrey9.github.io/jira-worklog-pulse/) (100% browser-local Strict CSP simulator with 3 presets & XSS-safe `.json`/`.html` audit export)
- **Source Repository (MIT):** [https://github.com/NGrey9/jira-worklog-pulse](https://github.com/NGrey9/jira-worklog-pulse)
- **Atlassian Marketplace Legal & Compliance Docs:** [Privacy Policy](https://ngrey9.github.io/jira-worklog-pulse/privacy.html) · [Terms & EULA](https://ngrey9.github.io/jira-worklog-pulse/terms.html) · [Security & Data Residency](https://ngrey9.github.io/jira-worklog-pulse/security.html) · [Support & SLA](https://ngrey9.github.io/jira-worklog-pulse/support.html)
- **Maintainer:** Nguyen Thanh Nhan (`NGrey9` — [VeriStack Studio](https://ngrey9.github.io/veristack-studio/))

---

## Zero-Egress *"Runs on Atlassian"* Architecture

Jira Worklog Pulse is engineered from the ground up to meet Atlassian's **Runs on Atlassian** program requirements so enterprise Jira administrators can adopt it without third-party data transfer reviews:

| Architectural Guarantee | Verification in `manifest.yml` & Codebase |
| :--- | :--- |
| **Zero External Data Egress** | `0` entries in `permissions.external`, `0` `remotes`, `0` `providers`, `0` `connectModules`. Production backend `src/` makes zero outbound HTTP calls. |
| **100% Atlassian-Hosted Storage** | Persists issue timelines, worklogs, timesheets, rate cards, and SLA policies exclusively in Atlassian `@forge/kvs` (`storage:app`), automatically inheriting your Jira Cloud Data Residency realm. |
| **Least-Privilege Scopes** | Only `read:jira-work`, `read:jira-user`, and `storage:app` — no Jira write/admin mutation scopes. |
| **Modern Serverless Runtime** | Atlassian Forge `nodejs24.x` (`arm64`, 256 MB) with `licensing.enabled: true`. |
| **Self-Contained Custom UI** | `static/ui/` and `static/icons/` are bundled locally inside Forge with zero external CDNs, fonts, or third-party scripts; all CSV/JSON exports download directly client-side via `Blob`. |

---

## Core Capabilities

1. **Business-Hours Time-in-Status SLA Engine (`src/core/sla-engine.ts`):**
   - Computes exact business-hour durations across any valid IANA timezone (`UTC`, `Europe/Berlin`, `America/New_York`, `Asia/Ho_Chi_Minh`, etc.) with two-pass Daylight Saving Time spring-forward/fall-back resolution, custom weekday windows, and holiday calendars.
   - Supports `startStatuses`, `pauseStatuses` (e.g., *Waiting for Customer*, *On Hold* excluded from SLA consumption), and `stopStatuses` (clock freeze with automatic resume if reopened).
   - Evaluates deterministic SLA states (`NOT_STARTED`, `ON_TRACK`, `PAUSED`, `AT_RISK >= 80%`, `BREACHED > 100%`, `MET`), replays unsorted/duplicate Jira changelogs idempotently, and aggregates Team SLA bottleneck rankings.

2. **Billable Worklog & Approval Ledger (`src/core/worklog-engine.ts`):**
   - Tracks manual worklogs and issue-level start/stop timers (`toggleTimer`), with automatic timer stop when `avi:jira:updated:issue` transitions an issue into a pause or stop status.
   - Calculates billable amounts using exact **integer cents** (`BigInt` commercial half-up rounding, zero IEEE-754 floating-point drift) across `USD`, `EUR`, and `GBP`, resolving a 6-tier rate hierarchy (`Project+User > Project+Role > Project Default > Global User > Global Role > Global Default`).
   - Groups reporting across `project`, `epic`, `user`, `issueType`, and `billable` dimensions.
   - Enforces weekly and monthly timesheet approval workflows (`DRAFT -> SUBMITTED -> APPROVED / REJECTED`) with immutable period locking, fail-closed RBAC (`ForgeJiraIdentityProvider`), anti-impersonation checks, and strict SOX **anti-self-approval / anti-self-rejection** (even for managers and admins).

3. **Client-Side Billing & SLA Audit Exporter (`src/core/exporter.ts`):**
   - Neutralizes OWASP CWE-1236 **CSV Formula Injection** triggers (`=`, `+`, `-`, `@`, `\t`, `\r`, and leading-whitespace/control-character bypasses) across every user-supplied column, with RFC 4180 quoting and optional UTF-8 BOM.
   - Produces deterministic **Audit JSON** billing and SLA packs sealed with a verifiable **SHA-256** integrity digest.

---

## Repository Structure

```text
jira-worklog-pulse/
├── manifest.yml                      # Forge nodejs24.x (arm64) manifest — 0 external egress
├── package.json                      # Node >=24, TypeScript strict, Vitest, @forge/*
├── tsconfig.json                     # Strict TypeScript compiler config
├── vitest.config.ts                  # Vitest test configuration
├── scripts/
│   └── verify-manifest.mjs           # Standalone @forge/manifest schema + Zero-Egress CLI check
├── src/
│   ├── index.ts                      # Forge Lambda entrypoints (resolverHandler & issueUpdatedTrigger)
│   ├── core/
│   │   ├── types.ts                  # Domain interfaces & standardized error hierarchy
│   │   ├── sla-engine.ts             # IANA/DST Business-Hours & Time-in-Status SLA Engine
│   │   ├── worklog-engine.ts         # BigInt integer-cents billing & Timesheet state machine
│   │   ├── exporter.ts               # OWASP CWE-1236 CSV sanitizer & SHA-256 Audit JSON exporter
│   │   └── manifest-validator.ts     # Static Runs-on-Atlassian Zero-Egress compliance evaluator
│   ├── storage/
│   │   ├── store.ts                  # StorageAdapter interface & PulseRepository
│   │   ├── forge-kvs-store.ts        # Production @forge/kvs adapter with cursor pagination
│   │   └── memory-store.ts           # Structured-clone in-memory adapter for tests & preview
│   ├── triggers/
│   │   └── issue-updated.ts          # Idempotent avi:jira:updated:issue handler & timer auto-stop
│   ├── resolvers/
│   │   ├── authz.ts                  # Fail-closed ForgeJiraIdentityProvider & RBAC guards
│   │   └── pulse-resolver.ts         # Full @forge/resolver handlers (PulseResolverService)
│   └── preview-server.ts             # Local interactive Custom UI preview server (safe path guard)
├── static/
│   ├── icons/pulse-icon.svg          # Local SVG resource (resource:pulse-icons;pulse-icon.svg)
│   └── ui/                           # Zero-CDN Forge Custom UI (index.html, styles.css, app.js)
├── tests/
│   ├── sla-engine.test.ts            # Business hours, weekends, holidays, IANA DST, SLA thresholds
│   ├── worklog-engine.test.ts        # BigInt integer cents, multi-currency, RBAC & anti-self-approval
│   ├── exporter.test.ts              # OWASP CWE-1236 formula injection & SHA-256 seal verification
│   ├── integration-resolvers-triggers.test.ts # End-to-end trigger, resolver, KVS & RBAC tests
│   ├── ui-bridge-and-preview.test.ts # Forge Custom UI Bridge contract & path traversal protection
│   ├── manifest-compliance.test.ts   # Zero-Egress checks + official @forge/manifest schema validation
│   └── verify-repo.test.mjs          # Zero-dependency repository & GitHub Pages governance suite
└── docs/                             # GitHub Pages & Atlassian Marketplace Trust/Legal Portal
    ├── .nojekyll                     # 0-byte GitHub Pages static marker
    ├── index.html                    # Product overview & interactive billing/seat estimator
    ├── privacy.html                  # Zero-Egress Privacy Policy (Atlassian Marketplace ready)
    ├── terms.html                    # Terms of Service & EULA
    ├── security.html                 # Runs on Atlassian Security, Trust & Data Residency Statement
    ├── support.html                  # Support Channels & Response SLA
    ├── styles.css                    # Responsive zero-CDN stylesheet
    ├── site.js                       # CSP-safe navigation toggle & local BigInt estimator
    └── favicon.svg                   # Local SVG favicon
```

---

## Local Verification & Interactive Preview

Requires **Node.js `>= 24.0.0`**.

```bash
# 1. Install locked dependencies
npm ci

# 2. Run strict TypeScript typechecking
npm run typecheck

# 3. Compile TypeScript to dist/
npm run build

# 4. Validate manifest.yml against official @forge/manifest schema & Zero-Egress rules
npm run verify:manifest

# 5. Run full Vitest suite (28 tests) + repository/docs governance suite
npm test

# 6. Optional: Launch local Custom UI preview server with seeded Jira issues & live resolvers
npm run preview
# Open http://127.0.0.1:4173 in your browser
```

---

## Quickstart: Deploy to Jira Cloud with Atlassian Forge CLI

1. **Install and authenticate `@forge/cli`** using an Atlassian API token created at [https://id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens):

```bash
npm install -g @forge/cli
forge --version
forge login
```

2. **Register your Atlassian Developer Console App ID:**
   `manifest.yml` ships with a syntax-valid schema UUID (`ari:cloud:ecosystem::app/00000000-0000-4000-8000-000000000001`) so offline `@forge/manifest` schema tests pass cleanly. Before your first deployment, run `forge register` to assign your real App ID:

```bash
forge register "Worklog & SLA Pulse"
```

3. **Lint, deploy, and install on a Jira Cloud Developer Site** (create a free developer site at [https://go.atlassian.com/cloud-dev](https://go.atlassian.com/cloud-dev)):

```bash
# Lint manifest & Forge standards
forge lint

# Deploy to development environment
forge deploy -e development

# Install onto your Jira Cloud site (select Jira when prompted)
forge install -e development

# After updating scopes or manifest modules, upgrade the installation
forge install --upgrade -e development
```

4. **Promote to production:**

```bash
forge deploy -e production
forge install -e production
```

Refer to the official [Atlassian Forge Documentation](https://developer.atlassian.com/platform/forge/) for Developer Console distribution and Marketplace listing workflows.

---

## Transparent AI-Assisted Development

Jira Worklog Pulse is designed, architected, reviewed, and maintained under human engineering oversight by **Nguyen Thanh Nhan (`NGrey9` — VeriStack Studio)** with AI-assisted development tooling. Every business-hours calculation, integer-cents rounding boundary, RBAC guard, CSV formula sanitizer, Forge Custom UI Bridge contract, and official `@forge/manifest` schema check is independently verified by deterministic automated test suites executed in continuous integration on Linux and Windows.

---

## Commercial Rollout, Enterprise SLA Consulting & Support

- **Self-Hosted MIT License (`$0`):** Deploy directly onto your own Jira Cloud instance under the [MIT License](./LICENSE).
- **Custom Enterprise Forge Rollouts & Integrations:** Need custom Jira SLA policies, multi-entity billing rate structures, or bespoke Zero-Egress Forge apps? Contact VeriStack Studio at [https://ngrey9.github.io/veristack-studio/#contact](https://ngrey9.github.io/veristack-studio/#contact) or email [nguyennhanqng123@gmail.com](mailto:nguyennhanqng123@gmail.com).
- **Security Reporting:** Follow [SECURITY.md](./SECURITY.md) or submit a private advisory at [https://github.com/NGrey9/jira-worklog-pulse/security/advisories/new](https://github.com/NGrey9/jira-worklog-pulse/security/advisories/new).
