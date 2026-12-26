# Contributing to Jira Worklog Pulse

Thank you for helping improve **Jira Worklog Pulse** (`Worklog & SLA Pulse`), an open-source Atlassian Forge *"Runs on Atlassian"* Zero-Egress application for Jira Cloud.

## Prerequisites

- **Node.js `>= 24.0.0`** (matches the Forge `nodejs24.x` runtime)
- **Git**
- **Atlassian Forge CLI (`@forge/cli`)** (optional, required only for `forge lint`, `forge register`, `forge deploy`, and `forge install` against a Jira Cloud developer site)

## Core Engineering Principles

1. **Zero Data Egress (*Runs on Atlassian*):** Never introduce `permissions.external`, `remotes`, `providers`, `connectModules`, external CDNs, or outbound HTTP calls in `manifest.yml`, `src/`, or `static/`. All Jira analytics, storage (`@forge/kvs`), and client-side exports must remain strictly inside Atlassian Forge and the user's browser.
2. **Exact Integer-Cents Billing (`src/core/worklog-engine.ts`):** Never use floating-point arithmetic (`Number` decimals) for monetary totals. All rates and billable amounts use integer minor units (`BigInt` half-up rounding) separated strictly by currency (`USD`, `EUR`, `GBP`).
3. **Fail-Closed RBAC & Segregation of Duties (`src/resolvers/authz.ts`, `src/resolvers/pulse-resolver.ts`):** Always derive caller identity from Forge's trusted `context.accountId`, reject user impersonation in payloads, enforce `admin`-only configuration mutations, and preserve anti-self-approval / anti-self-rejection guards.
4. **Security-First Regression Tests:** Any change touching SLA business-hours math, DST transitions, timesheet locking, RBAC, CSV formula neutralization (OWASP CWE-1236), Forge Bridge integration, or static path safety must include automated tests.
5. **Clean Public Hygiene:** Never commit secrets, Atlassian API tokens, `.env` files, build outputs (`dist/`), `node_modules/`, local filesystem paths, unowned placeholder domains, or fabricated commercial links.
6. **AI-Assisted Contributions:** AI-assisted contributions are welcome provided the author reviews every line, understands the Atlassian Forge security model, verifies the full test and manifest validation matrix locally, and notes material AI assistance in the pull request description.

## Local Verification Workflow

Before opening a pull request, run the full verification suite locally:

```bash
# 1. Install dependencies from lockfile
npm ci

# 2. Type-check TypeScript (strict + noUncheckedIndexedAccess)
npm run typecheck

# 3. Compile TypeScript to dist/
npm run build

# 4. Validate manifest.yml against official @forge/manifest schema & Zero-Egress rules
npm run verify:manifest

# 5. Run full Vitest unit, integration, bridge, manifest & repository governance tests
npm test
```

You can also run the zero-dependency repository & GitHub Pages governance verifier standalone:

```bash
node --test tests/verify-repo.test.mjs
```

## Pull Request Process

1. Fork `https://github.com/NGrey9/jira-worklog-pulse` and create a focused branch from `main`.
2. Keep commits scoped, descriptive, and free of untracked build artifacts (`dist/`, `node_modules/`, `.env`).
3. Confirm CI passes across both `ubuntu-latest` and `windows-latest`.
4. Update `README.md`, `docs/`, or `CHANGELOG.md` whenever changing Forge modules, scopes, SLA rules, or export schemas.

## Licensing

By contributing to Jira Worklog Pulse, you agree that your contributions will be licensed under the [MIT License](./LICENSE).

## Security Issues

If you discover a security vulnerability, please follow [SECURITY.md](./SECURITY.md) instead of opening a public issue.
