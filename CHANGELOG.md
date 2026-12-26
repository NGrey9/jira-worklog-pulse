# Changelog

All notable changes to **Jira Worklog Pulse** (`Worklog & SLA Pulse`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-26 (Zero-Install Docs Workbench)

### Added
- **Live Agency Billable Leakage & Retainer Burn Workbench (`docs/` v1.1.0):**
  - Enforced Strict Content Security Policy (`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'self'; object-src 'none';`) across all 5 Atlassian Marketplace GitHub Pages documents (`index.html`, `privacy.html`, `security.html`, `terms.html`, `support.html`).
  - Added **3-Preset Agency Billable Leakage & Jira Worklog Audit Simulator** with live JSON worklog editing and exact BigInt integer-cents rating matching `src/core/worklog-engine.ts`:
    - (a) *Software Agency — 18% Unbilled Scope Creep* (flags non-billable scope creep + retainer cap overruns + monthly/annualized USD leakage),
    - (b) *Enterprise SLA Retainer — Near-Overrun Alert (94% Burn)* (per-client early warning + true delivery margin after engineer cost),
    - (c) *High-Margin Audited Sprint (98% Billable Capture, 0 Missing Worklogs)*.
  - Added **Client Utilization & Retainer Audit Report** downloads (`.json` and XSS-escaped Printable `.html` with `script-src 'none'` CSP) plus Print/PDF rules.
  - Expanded `tests/verify-repo.test.mjs` with Strict CSP, 3-preset BigInt audit math, malformed JSON resilience, and XSS printable report escaping regression tests.

## [1.0.0] - 2026-12-26

### Added
- **Atlassian Forge *"Runs on Atlassian"* Zero-Egress Architecture (`manifest.yml`, `src/index.ts`):**
  - Configured for Atlassian Forge `nodejs24.x` (`arm64`, 256 MB) with `licensing.enabled: true`.
  - Declares three Jira Cloud Custom UI modules (`jira:issuePanel`, `jira:projectPage`, `jira:globalPage`), product trigger (`avi:jira:updated:issue`, `avi:jira:created:issue`), and two Forge Lambda handlers (`resolverHandler`, `issueUpdatedTrigger`).
  - Minimal least-privilege scopes (`read:jira-work`, `read:jira-user`, `storage:app`) with zero `permissions.external`, zero `remotes`, zero `providers`, and zero `connectModules`.
- **Business-Hours & Time-in-Status SLA Engine (`src/core/sla-engine.ts`):**
  - Minute-accurate business-hours calculation across arbitrary IANA timezones with two-pass DST spring-forward/fall-back resolution, weekday schedules, and custom holiday lists.
  - Supports configurable `startStatuses`, `pauseStatuses` (excluded from SLA budget), and `stopStatuses` (clock freeze with reopen resume), plus exact `AT_RISK` (`>= 80%`) and `BREACHED` (`> 100%`) state transitions.
  - Idempotent, chronologically sorted Jira changelog replay and Team SLA bottleneck aggregation.
- **Billable Worklog & Approval Ledger (`src/core/worklog-engine.ts`):**
  - Exact integer-cents computation via `BigInt` commercial half-up rounding across `USD`, `EUR`, and `GBP` with zero floating-point drift.
  - Six-tier rate resolution hierarchy (`Project+User > Project+Role > Project Default > Global User > Global Role > Global Default`) and multi-dimensional grouping (`project`, `epic`, `user`, `issueType`, `billable`).
  - Weekly/monthly timesheet approval state machine (`DRAFT -> SUBMITTED -> APPROVED / REJECTED`) with immutable period locking and SOX anti-self-approval / anti-self-rejection enforcement.
- **Client-Side Billing & SLA Audit Exporter (`src/core/exporter.ts`):**
  - OWASP CWE-1236 CSV Formula Injection neutralization across all user-supplied fields (`=`, `+`, `-`, `@`, `\t`, `\r`, and leading-whitespace bypasses) with RFC 4180 quoting and optional UTF-8 BOM.
  - Deterministic, tamper-evident JSON billing and SLA audit packs sealed with SHA-256 digests.
- **Forge Storage, Triggers, Fail-Closed AuthZ & Custom UI (`src/storage/`, `src/triggers/`, `src/resolvers/`, `static/`):**
  - Production `@forge/kvs` adapter (`ForgeKvsStorageAdapter`) with pagination + `InMemoryStorageAdapter` for deterministic tests and local preview (`src/preview-server.ts` with hardened `resolveSafeStaticPath`).
  - Idempotent `avi:jira:updated:issue` trigger that auto-stops active timers when issues transition into pause/stop statuses.
  - Fail-closed `ForgeJiraIdentityProvider` and `@forge/resolver` handler (`PulseResolverService`) with strict RBAC and anti-impersonation guards.
  - Zero-CDN, DOM `textContent`-only Custom UI (`static/ui/`) supporting native Forge Bridge (`window.__bridge.callBridge`), optional shim, and local preview mode, plus bundled local SVG icon (`static/icons/pulse-icon.svg`).
- **Verification, OpenSSF Governance & Atlassian Marketplace Trust Center (`tests/`, `scripts/`, `docs/`, `.github/workflows/ci.yml`):**
  - Full Vitest suite covering SLA engine, worklog/approval engine, exporter formula safety, end-to-end trigger/resolver/RBAC integration, Custom UI bridge & preview path safety, and official `@forge/manifest` schema + Zero-Egress compliance.
  - Standalone manifest verifier (`scripts/verify-manifest.mjs`) and zero-dependency repository/docs governance test suite (`tests/verify-repo.test.mjs`).
  - Cross-platform Linux & Windows Node.js 24 CI workflow, MIT `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, and Atlassian Marketplace GitHub Pages portal (`docs/index.html`, `docs/privacy.html`, `docs/terms.html`, `docs/security.html`, `docs/support.html`).
