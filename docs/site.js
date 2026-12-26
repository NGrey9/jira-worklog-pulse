'use strict';

/**
 * Jira Worklog Pulse v1.1.0 — Zero-Install Agency Billable Leakage & Retainer Burn Workbench
 * + Interactive Billing & Seat Licensing Estimator
 * - 100% client-side BigInt integer-cents arithmetic matching src/core/worklog-engine.ts.
 * - Strict CSP compatible: 0 external CDNs, 0 network requests, 0 raw HTML DOM sinks.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WorklogPulseCalc = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var WORKBENCH_VERSION = '1.1.0';
  var CURRENCY_SYMBOLS = {
    USD: '$',
    EUR: '€',
    GBP: '£'
  };

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeText(raw, fallback, maxLen) {
    var limit = maxLen || 140;
    var cleaned = String(raw === null || raw === undefined ? '' : raw)
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .trim()
      .slice(0, limit);
    return cleaned || fallback;
  }

  function clampInt(val, min, max, fallback) {
    var num = Number.parseInt(String(val), 10);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  /**
   * Mirrors src/core/worklog-engine.ts: exact BigInt integer-cents computation
   * with commercial half-up rounding and zero floating-point drift.
   */
  function calculateAmountCents(durationMinutes, hourlyRateCents) {
    var mins = BigInt(clampInt(durationMinutes, 0, 10000000, 0));
    var rate = BigInt(clampInt(hourlyRateCents, 0, 100000000, 0));
    return Number((rate * mins + 30n) / 60n);
  }

  function computeBasisPoints(numerator, denominator) {
    if (!denominator || denominator <= 0) return 0;
    var num = BigInt(Math.trunc(numerator));
    var den = BigInt(Math.trunc(denominator));
    if (num === 0n) return 0;
    var negative = (num < 0n) !== (den < 0n);
    var absNum = num < 0n ? -num : num;
    var absDen = den < 0n ? -den : den;
    var bps = (absNum * 10000n * 2n + absDen) / (absDen * 2n);
    return Number(negative ? -bps : bps);
  }

  function formatBps(bps) {
    var neg = bps < 0;
    var abs = Math.abs(Math.trunc(bps));
    var whole = Math.floor(abs / 100);
    var frac = String(abs % 100).padStart(2, '0');
    return (neg ? '-' : '') + whole + '.' + frac + '%';
  }

  function formatMinutesAsHours(mins) {
    var safe = Math.trunc(mins || 0);
    var neg = safe < 0;
    var abs = Math.abs(safe);
    var hundredths = Math.round((abs * 100) / 60);
    var whole = Math.floor(hundredths / 100);
    var frac = String(hundredths % 100).padStart(2, '0');
    return (neg ? '-' : '') + whole + '.' + frac + ' h';
  }

  function formatCents(cents, currency) {
    var sym = Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, currency)
      ? CURRENCY_SYMBOLS[currency]
      : '$';
    var abs = Math.abs(Math.trunc(cents));
    var major = Math.floor(abs / 100).toLocaleString('en-US');
    var minor = String(abs % 100).padStart(2, '0');
    return (cents < 0 ? '-' : '') + sym + major + '.' + minor;
  }

  /**
   * Calculates monthly Atlassian Forge Marketplace target seat licensing & billable capture.
   */
  function calculatePulseEstimate(input) {
    var seats = clampInt(input.seats, 1, 5000, 25);
    var billableMinutesPerSeat = clampInt(input.billableMinutesPerSeat, 1, 12000, 600);
    var hourlyRateDollars = clampInt(input.hourlyRateDollars, 10, 1000, 125);
    var currency = Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, input.currency)
      ? input.currency
      : 'USD';

    var hourlyRateCents = hourlyRateDollars * 100;
    var totalMinutes = seats * billableMinutesPerSeat;
    var totalBillableCents = calculateAmountCents(totalMinutes, hourlyRateCents);

    var marketplaceMonthlyCents = 0;
    var tierLabel = 'Free Tier (<= 10 users)';
    if (seats > 10 && seats <= 100) {
      marketplaceMonthlyCents = seats * 120;
      tierLabel = 'Standard Team ($1.20/user/mo)';
    } else if (seats > 100 && seats <= 250) {
      marketplaceMonthlyCents = seats * 95;
      tierLabel = 'Growth Team ($0.95/user/mo)';
    } else if (seats > 250) {
      marketplaceMonthlyCents = seats * 80;
      tierLabel = 'Enterprise Team ($0.80/user/mo)';
    }

    return {
      seats: seats,
      currency: currency,
      totalMinutes: totalMinutes,
      totalHoursFormatted: (totalMinutes / 60).toFixed(2) + ' h',
      hourlyRateFormatted: formatCents(hourlyRateCents, currency) + ' / hr',
      totalBillableCents: totalBillableCents,
      totalBillableFormatted: formatCents(totalBillableCents, currency),
      tierLabel: tierLabel,
      marketplaceMonthlyCents: marketplaceMonthlyCents,
      marketplaceMonthlyFormatted: formatCents(marketplaceMonthlyCents, 'USD') + ' / mo',
      selfHostedFormatted: '$0.00 / mo (MIT + Atlassian Forge)'
    };
  }

  /**
   * 3 Commercial Agency & Enterprise Retainer Presets (v1.1.0)
   */
  var WORKBENCH_PRESETS = {
    'scope-creep': {
      key: 'scope-creep',
      label: 'Software Agency — 18% Unbilled Scope Creep',
      summaryNote:
        'Flags 26.00 h of non-billable client scope creep plus 10.00 h exceeding ACME retainer cap (exact 18.00% unbilled effort = $5,520.00/mo leaked) and 2 completed issues with missing worklogs.',
      payload: {
        agencyName: 'Northstar Cloud Engineering',
        currency: 'USD',
        billingPeriod: '2026-12 Monthly Cycle',
        activeSeats: 18,
        retainers: [
          {
            projectKey: 'ACME',
            clientName: 'Acme FinTech Core',
            capMinutes: 7200,
            hourlyRateCents: 15000,
            engineerCostRateCents: 8000,
            alertThresholdPct: 85
          },
          {
            projectKey: 'ORION',
            clientName: 'Orion Data Platform',
            capMinutes: 3600,
            hourlyRateCents: 16000,
            engineerCostRateCents: 8500,
            alertThresholdPct: 85
          }
        ],
        worklogs: [
          {
            id: 'WL-101',
            issueKey: 'ACME-401',
            projectKey: 'ACME',
            userDisplayName: 'Alex Chen',
            billingRole: 'Senior Engineer',
            durationMinutes: 3600,
            billable: true,
            hourlyRateCents: 15000,
            engineerCostRateCents: 8000,
            description: 'OAuth2 SSO federation & session rotation'
          },
          {
            id: 'WL-102',
            issueKey: 'ACME-412',
            projectKey: 'ACME',
            userDisplayName: 'Priya Nair',
            billingRole: 'Staff Engineer',
            durationMinutes: 3600,
            billable: true,
            hourlyRateCents: 15000,
            engineerCostRateCents: 8000,
            description: 'Ledger settlement API refactor'
          },
          {
            id: 'WL-103',
            issueKey: 'ACME-419',
            projectKey: 'ACME',
            userDisplayName: 'Alex Chen',
            billingRole: 'Senior Engineer',
            durationMinutes: 840,
            billable: false,
            hourlyRateCents: 15000,
            engineerCostRateCents: 8000,
            description: 'Unflagged Slack hotfix & ad-hoc stakeholder review'
          },
          {
            id: 'WL-104',
            issueKey: 'ACME-425',
            projectKey: 'ACME',
            userDisplayName: 'Marcus Lee',
            billingRole: 'DevOps Engineer',
            durationMinutes: 600,
            billable: true,
            hourlyRateCents: 15000,
            engineerCostRateCents: 8000,
            description: 'Extra VPC peering & staging cutover past 120h cap'
          },
          {
            id: 'WL-201',
            issueKey: 'ORION-204',
            projectKey: 'ORION',
            userDisplayName: 'Hannah Kim',
            billingRole: 'Data Engineer',
            durationMinutes: 2640,
            billable: true,
            hourlyRateCents: 16000,
            engineerCostRateCents: 8500,
            description: 'Warehouse CDC ingestion pipeline'
          },
          {
            id: 'WL-202',
            issueKey: 'ORION-211',
            projectKey: 'ORION',
            userDisplayName: 'Hannah Kim',
            billingRole: 'Data Engineer',
            durationMinutes: 720,
            billable: false,
            hourlyRateCents: 16000,
            engineerCostRateCents: 8500,
            description: 'Unbilled QA rework & ad-hoc CSV export tweaks'
          }
        ],
        missingWorklogIssues: [
          {
            issueKey: 'ACME-429',
            projectKey: 'ACME',
            assignee: 'Marcus Lee',
            status: 'Done',
            estimatedMinutes: 240,
            summary: 'Production Terraform IAM policy patch (0m logged)'
          },
          {
            issueKey: 'ORION-215',
            projectKey: 'ORION',
            assignee: 'Hannah Kim',
            status: 'Done',
            estimatedMinutes: 120,
            summary: 'Warehouse schema drift alert triage (0m logged)'
          }
        ]
      }
    },
    'retainer-burn': {
      key: 'retainer-burn',
      label: 'Enterprise SLA Retainer — Near-Overrun Alert (94% Burn)',
      summaryNote:
        'Triggers early-warning alert for FinBank Tier-1 SLA at exact 94.00% retainer burn (6.00 h remaining before overrun) alongside MedCore at 82.50% AT RISK and true margin after SRE cost.',
      payload: {
        agencyName: 'Veritas Enterprise Managed Services',
        currency: 'USD',
        billingPeriod: '2026-12 Enterprise SLA Cycle',
        activeSeats: 32,
        retainers: [
          {
            projectKey: 'FINBANK',
            clientName: 'FinBank Tier-1 SLA Retainer',
            capMinutes: 6000,
            hourlyRateCents: 18500,
            engineerCostRateCents: 9500,
            alertThresholdPct: 85
          },
          {
            projectKey: 'MEDCORE',
            clientName: 'MedCore Cloud Operations SLA',
            capMinutes: 4800,
            hourlyRateCents: 18000,
            engineerCostRateCents: 8800,
            alertThresholdPct: 85
          }
        ],
        worklogs: [
          {
            id: 'WL-301',
            issueKey: 'FINBANK-901',
            projectKey: 'FINBANK',
            userDisplayName: 'Elena Rossi',
            billingRole: 'Principal SRE',
            durationMinutes: 2400,
            billable: true,
            hourlyRateCents: 18500,
            engineerCostRateCents: 9500,
            description: 'PCI-DSS vault rotation & mTLS hardening'
          },
          {
            id: 'WL-302',
            issueKey: 'FINBANK-908',
            projectKey: 'FINBANK',
            userDisplayName: 'Devon Brooks',
            billingRole: 'Security Lead',
            durationMinutes: 2100,
            billable: true,
            hourlyRateCents: 18500,
            engineerCostRateCents: 9500,
            description: 'P1 incident escalation & SOC2 evidence pack'
          },
          {
            id: 'WL-303',
            issueKey: 'FINBANK-915',
            projectKey: 'FINBANK',
            userDisplayName: 'Elena Rossi',
            billingRole: 'Principal SRE',
            durationMinutes: 1140,
            billable: true,
            hourlyRateCents: 18500,
            engineerCostRateCents: 9500,
            description: 'Multi-region DR failover rehearsal'
          },
          {
            id: 'WL-304',
            issueKey: 'MEDCORE-310',
            projectKey: 'MEDCORE',
            userDisplayName: 'Sora Takahashi',
            billingRole: 'Cloud Architect',
            durationMinutes: 2880,
            billable: true,
            hourlyRateCents: 18000,
            engineerCostRateCents: 8800,
            description: 'HIPAA audit trail pipeline hardening'
          },
          {
            id: 'WL-305',
            issueKey: 'MEDCORE-318',
            projectKey: 'MEDCORE',
            userDisplayName: 'Sora Takahashi',
            billingRole: 'Cloud Architect',
            durationMinutes: 1080,
            billable: true,
            hourlyRateCents: 18000,
            engineerCostRateCents: 8800,
            description: 'Database p99 latency optimization'
          },
          {
            id: 'WL-306',
            issueKey: 'MEDCORE-322',
            projectKey: 'MEDCORE',
            userDisplayName: 'Devon Brooks',
            billingRole: 'Security Lead',
            durationMinutes: 120,
            billable: false,
            hourlyRateCents: 18000,
            engineerCostRateCents: 8800,
            description: 'Unbilled executive SLA governance review'
          }
        ],
        missingWorklogIssues: [
          {
            issueKey: 'FINBANK-919',
            projectKey: 'FINBANK',
            assignee: 'Devon Brooks',
            status: 'Resolved',
            estimatedMinutes: 180,
            summary: 'Emergency WAF rule update during P1 spike (0m logged)'
          }
        ]
      }
    },
    'audited-sprint': {
      key: 'audited-sprint',
      label: 'High-Margin Audited Sprint (98% Billable Capture · 0 Missing Worklogs)',
      summaryNote:
        'SOX-locked sprint delivering exact 98.00% billable capture, 0 missing worklogs, 0 cap overruns, healthy 75.00% peak retainer burn, and 54.69% true net delivery margin.',
      payload: {
        agencyName: 'Apex Audited Delivery Pod',
        currency: 'USD',
        billingPeriod: '2026-12 Sprint 14 (SOX Locked)',
        activeSeats: 15,
        retainers: [
          {
            projectKey: 'CLOUDX',
            clientName: 'CloudX Core Platform',
            capMinutes: 7200,
            hourlyRateCents: 17500,
            engineerCostRateCents: 7800,
            alertThresholdPct: 85
          },
          {
            projectKey: 'VERDANT',
            clientName: 'Verdant Analytics Suite',
            capMinutes: 4800,
            hourlyRateCents: 17000,
            engineerCostRateCents: 7500,
            alertThresholdPct: 85
          }
        ],
        worklogs: [
          {
            id: 'WL-501',
            issueKey: 'CLOUDX-501',
            projectKey: 'CLOUDX',
            userDisplayName: 'Liam Vance',
            billingRole: 'Staff Engineer',
            durationMinutes: 3000,
            billable: true,
            hourlyRateCents: 17500,
            engineerCostRateCents: 7800,
            description: 'Multi-region active-active failover engine'
          },
          {
            id: 'WL-502',
            issueKey: 'CLOUDX-504',
            projectKey: 'CLOUDX',
            userDisplayName: 'Nadia Patel',
            billingRole: 'QA Lead',
            durationMinutes: 2400,
            billable: true,
            hourlyRateCents: 17500,
            engineerCostRateCents: 7800,
            description: 'Automated chaos & load-test verification suite'
          },
          {
            id: 'WL-503',
            issueKey: 'CLOUDX-509',
            projectKey: 'CLOUDX',
            userDisplayName: 'Liam Vance',
            billingRole: 'Staff Engineer',
            durationMinutes: 120,
            billable: false,
            hourlyRateCents: 17500,
            engineerCostRateCents: 7800,
            description: 'Approved internal sprint release retrospective'
          },
          {
            id: 'WL-504',
            issueKey: 'VERDANT-112',
            projectKey: 'VERDANT',
            userDisplayName: 'Chloe Grant',
            billingRole: 'Senior Engineer',
            durationMinutes: 2400,
            billable: true,
            hourlyRateCents: 17000,
            engineerCostRateCents: 7500,
            description: 'Streaming telemetry aggregation service'
          },
          {
            id: 'WL-505',
            issueKey: 'VERDANT-118',
            projectKey: 'VERDANT',
            userDisplayName: 'Chloe Grant',
            billingRole: 'Senior Engineer',
            durationMinutes: 1020,
            billable: true,
            hourlyRateCents: 17000,
            engineerCostRateCents: 7500,
            description: 'Role-scoped executive dashboard filters'
          },
          {
            id: 'WL-506',
            issueKey: 'VERDANT-120',
            projectKey: 'VERDANT',
            userDisplayName: 'Nadia Patel',
            billingRole: 'QA Lead',
            durationMinutes: 60,
            billable: false,
            hourlyRateCents: 17000,
            engineerCostRateCents: 7500,
            description: 'Internal engineering demo & handoff notes'
          }
        ],
        missingWorklogIssues: []
      }
    }
  };

  /**
   * Audits Agency Jira Worklogs & Retainer Caps in exact BigInt integer cents.
   * Accepts a JSON string or plain object; never throws on malformed JSON.
   */
  function auditAgencyWorklogs(rawInput, overrides) {
    var ov = overrides || {};
    var parsed = null;
    if (typeof rawInput === 'string') {
      try {
        parsed = JSON.parse(rawInput);
      } catch (err) {
        return {
          ok: false,
          schemaVersion: WORKBENCH_VERSION,
          agencyName: sanitizeText(ov.agencyName, 'Agency Audit Workspace', 120),
          currency: Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, ov.currency) ? ov.currency : 'USD',
          error: 'Invalid JSON payload: ' + (err && err.message ? err.message : 'Unable to parse JSON')
        };
      }
    } else if (rawInput && typeof rawInput === 'object') {
      parsed = rawInput;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        schemaVersion: WORKBENCH_VERSION,
        agencyName: sanitizeText(ov.agencyName, 'Agency Audit Workspace', 120),
        currency: 'USD',
        error: 'Payload root must be a JSON object containing retainers[] and worklogs[].'
      };
    }

    var rawWorklogs = Array.isArray(parsed.worklogs) ? parsed.worklogs : [];
    var rawRetainers = Array.isArray(parsed.retainers) ? parsed.retainers : [];
    var rawMissing = Array.isArray(parsed.missingWorklogIssues) ? parsed.missingWorklogIssues : [];

    var agencyName = sanitizeText(
      ov.agencyName !== undefined && String(ov.agencyName).trim() !== ''
        ? ov.agencyName
        : parsed.agencyName,
      'Agency Delivery Practice',
      120
    );
    var currencyCandidate = ov.currency || parsed.currency || 'USD';
    var currency = Object.prototype.hasOwnProperty.call(CURRENCY_SYMBOLS, currencyCandidate)
      ? currencyCandidate
      : 'USD';
    var billingPeriod = sanitizeText(parsed.billingPeriod, 'Current Billing Cycle', 80);
    var activeSeats = clampInt(parsed.activeSeats, 1, 5000, 25);

    // Index retainers by projectKey
    var retainerMap = Object.create(null);
    var clientOrder = [];

    rawRetainers.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var pk = sanitizeText(r.projectKey, 'GEN', 32).toUpperCase();
      if (!retainerMap[pk]) {
        clientOrder.push(pk);
      }
      retainerMap[pk] = {
        projectKey: pk,
        clientName: sanitizeText(r.clientName, pk + ' Client Retainer', 100),
        capMinutes: clampInt(r.capMinutes, 0, 1000000, 0),
        hourlyRateCents: clampInt(r.hourlyRateCents, 0, 10000000, 15000),
        engineerCostRateCents: clampInt(r.engineerCostRateCents, 0, 10000000, 8000),
        alertThresholdPct: clampInt(r.alertThresholdPct, 50, 100, 85),
        totalLoggedMinutes: 0,
        billableLoggedMinutes: 0,
        invoicableMinutes: 0,
        nonBillableMinutes: 0,
        capOverrunMinutes: 0,
        invoicableRevenueCents: 0,
        nonBillableLeakageCents: 0,
        capOverrunLeakageCents: 0,
        totalLeakageCents: 0,
        engineerCostCents: 0,
        missingWorklogCount: 0,
        missingWorklogExposureCents: 0
      };
    });

    function ensureClient(pk, fallbackRate, fallbackCost) {
      if (!retainerMap[pk]) {
        clientOrder.push(pk);
        retainerMap[pk] = {
          projectKey: pk,
          clientName: pk + ' (Time & Materials)',
          capMinutes: 0,
          hourlyRateCents: fallbackRate,
          engineerCostRateCents: fallbackCost,
          alertThresholdPct: 85,
          totalLoggedMinutes: 0,
          billableLoggedMinutes: 0,
          invoicableMinutes: 0,
          nonBillableMinutes: 0,
          capOverrunMinutes: 0,
          invoicableRevenueCents: 0,
          nonBillableLeakageCents: 0,
          capOverrunLeakageCents: 0,
          totalLeakageCents: 0,
          engineerCostCents: 0,
          missingWorklogCount: 0,
          missingWorklogExposureCents: 0
        };
      }
      return retainerMap[pk];
    }

    var evaluatedEntries = [];
    var totalLoggedMinutes = 0;
    var totalBillableLoggedMinutes = 0;
    var totalInvoicableMinutes = 0;
    var totalNonBillableMinutes = 0;
    var totalCapOverrunMinutes = 0;
    var totalInvoicableRevenueCents = 0;
    var totalNonBillableLeakageCents = 0;
    var totalCapOverrunLeakageCents = 0;
    var totalEngineerCostCents = 0;

    rawWorklogs.forEach(function (w, idx) {
      if (!w || typeof w !== 'object') return;
      var pk = sanitizeText(w.projectKey, 'GEN', 32).toUpperCase();
      var baseClient = retainerMap[pk];
      var rateCents = clampInt(
        w.hourlyRateCents !== undefined ? w.hourlyRateCents : baseClient ? baseClient.hourlyRateCents : 15000,
        0,
        10000000,
        15000
      );
      var costCents = clampInt(
        w.engineerCostRateCents !== undefined
          ? w.engineerCostRateCents
          : baseClient
            ? baseClient.engineerCostRateCents
            : 8000,
        0,
        10000000,
        8000
      );
      var client = ensureClient(pk, rateCents, costCents);

      var durationMinutes = clampInt(w.durationMinutes, 0, 1000000, 0);
      var isBillable = Boolean(w.billable);
      var engCost = calculateAmountCents(durationMinutes, costCents);

      var invoicableMins = 0;
      var capOverrunMins = 0;
      var nonBillableMins = 0;
      var invoicableRev = 0;
      var leakedRev = 0;
      var auditFlag = 'CLEAN';
      var auditSeverity = 'pass';

      if (isBillable) {
        if (client.capMinutes > 0) {
          var remainingCap = Math.max(0, client.capMinutes - client.invoicableMinutes);
          invoicableMins = Math.min(durationMinutes, remainingCap);
          capOverrunMins = durationMinutes - invoicableMins;
        } else {
          invoicableMins = durationMinutes;
        }
        invoicableRev = calculateAmountCents(invoicableMins, rateCents);
        leakedRev = calculateAmountCents(capOverrunMins, rateCents);

        if (capOverrunMins > 0) {
          auditFlag = 'CAP OVERRUN';
          auditSeverity = 'danger';
        }
      } else {
        nonBillableMins = durationMinutes;
        leakedRev = calculateAmountCents(nonBillableMins, rateCents);
        auditFlag = 'UNBILLED SCOPE';
        auditSeverity = 'warn';
      }

      client.totalLoggedMinutes += durationMinutes;
      client.engineerCostCents += engCost;
      if (isBillable) {
        client.billableLoggedMinutes += durationMinutes;
        client.invoicableMinutes += invoicableMins;
        client.capOverrunMinutes += capOverrunMins;
        client.invoicableRevenueCents += invoicableRev;
        client.capOverrunLeakageCents += leakedRev;
      } else {
        client.nonBillableMinutes += nonBillableMins;
        client.nonBillableLeakageCents += leakedRev;
      }
      client.totalLeakageCents = client.nonBillableLeakageCents + client.capOverrunLeakageCents;

      totalLoggedMinutes += durationMinutes;
      totalBillableLoggedMinutes += isBillable ? durationMinutes : 0;
      totalInvoicableMinutes += invoicableMins;
      totalNonBillableMinutes += nonBillableMins;
      totalCapOverrunMinutes += capOverrunMins;
      totalInvoicableRevenueCents += invoicableRev;
      totalNonBillableLeakageCents += isBillable ? 0 : leakedRev;
      totalCapOverrunLeakageCents += isBillable ? leakedRev : 0;
      totalEngineerCostCents += engCost;

      evaluatedEntries.push({
        id: sanitizeText(w.id, 'WL-' + String(idx + 1), 40),
        issueKey: sanitizeText(w.issueKey, pk + '-' + String(idx + 1), 40),
        projectKey: pk,
        userDisplayName: sanitizeText(w.userDisplayName, 'Unassigned Engineer', 80),
        billingRole: sanitizeText(w.billingRole, 'Engineer', 60),
        durationMinutes: durationMinutes,
        billable: isBillable,
        hourlyRateCents: rateCents,
        engineerCostRateCents: costCents,
        invoicableMinutes: invoicableMins,
        capOverrunMinutes: capOverrunMins,
        nonBillableMinutes: nonBillableMins,
        invoicableRevenueCents: invoicableRev,
        leakedRevenueCents: leakedRev,
        engineerCostCents: engCost,
        auditFlag: auditFlag,
        auditSeverity: auditSeverity,
        description: sanitizeText(w.description, 'Worklog entry', 180)
      });
    });

    // Missing Worklog Issues (Resolved Jira tickets with 0 logged worklogs)
    var missingIssues = [];
    var totalMissingExposureCents = 0;
    rawMissing.forEach(function (m, idx) {
      if (!m || typeof m !== 'object') return;
      var pk = sanitizeText(m.projectKey, 'GEN', 32).toUpperCase();
      var client = retainerMap[pk];
      var estMins = clampInt(m.estimatedMinutes, 0, 100000, 120);
      var estRate = client ? client.hourlyRateCents : 15000;
      var exposureCents = calculateAmountCents(estMins, estRate);
      if (client) {
        client.missingWorklogCount += 1;
        client.missingWorklogExposureCents += exposureCents;
      }
      totalMissingExposureCents += exposureCents;
      missingIssues.push({
        issueKey: sanitizeText(m.issueKey, pk + '-MISS-' + String(idx + 1), 40),
        projectKey: pk,
        assignee: sanitizeText(m.assignee, 'Unassigned', 80),
        status: sanitizeText(m.status, 'Done', 40),
        estimatedMinutes: estMins,
        estimatedExposureCents: exposureCents,
        summary: sanitizeText(m.summary, 'Completed Jira issue with 0 logged minutes', 180)
      });
    });

    // Finalize Client Retainer Burn & Margin metrics
    var peakBurnBps = 0;
    var peakBurnClient = null;
    var clients = clientOrder.map(function (pk) {
      var c = retainerMap[pk];
      var burnBps = c.capMinutes > 0 ? computeBasisPoints(c.billableLoggedMinutes, c.capMinutes) : 0;
      var remainingMinutes = c.capMinutes > 0 ? c.capMinutes - c.billableLoggedMinutes : 0;
      var netMarginCents = c.invoicableRevenueCents - c.engineerCostCents;
      var netMarginBps = c.invoicableRevenueCents > 0
        ? computeBasisPoints(netMarginCents, c.invoicableRevenueCents)
        : 0;

      var burnStatus = 'HEALTHY';
      var burnTone = 'trust';
      if (c.capMinutes > 0) {
        if (burnBps > 10000) {
          burnStatus = 'CAP OVERRUN';
          burnTone = 'danger';
        } else if (burnBps >= 9000) {
          burnStatus = 'NEAR OVERRUN';
          burnTone = 'danger';
        } else if (burnBps >= c.alertThresholdPct * 100 - 500) {
          burnStatus = 'AT RISK';
          burnTone = 'warn';
        }
      } else {
        burnStatus = 'T&M';
        burnTone = 'blue';
      }

      if (c.capMinutes > 0 && burnBps >= peakBurnBps) {
        peakBurnBps = burnBps;
        peakBurnClient = {
          projectKey: c.projectKey,
          clientName: c.clientName,
          burnBps: burnBps,
          burnStatus: burnStatus,
          remainingMinutes: remainingMinutes
        };
      }

      return {
        projectKey: c.projectKey,
        clientName: c.clientName,
        capMinutes: c.capMinutes,
        hourlyRateCents: c.hourlyRateCents,
        engineerCostRateCents: c.engineerCostRateCents,
        totalLoggedMinutes: c.totalLoggedMinutes,
        billableLoggedMinutes: c.billableLoggedMinutes,
        invoicableMinutes: c.invoicableMinutes,
        nonBillableMinutes: c.nonBillableMinutes,
        capOverrunMinutes: c.capOverrunMinutes,
        unbilledTotalMinutes: c.nonBillableMinutes + c.capOverrunMinutes,
        remainingMinutes: remainingMinutes,
        burnBps: burnBps,
        burnStatus: burnStatus,
        burnTone: burnTone,
        invoicableRevenueCents: c.invoicableRevenueCents,
        nonBillableLeakageCents: c.nonBillableLeakageCents,
        capOverrunLeakageCents: c.capOverrunLeakageCents,
        totalLeakageCents: c.totalLeakageCents,
        engineerCostCents: c.engineerCostCents,
        netMarginCents: netMarginCents,
        netMarginBps: netMarginBps,
        missingWorklogCount: c.missingWorklogCount,
        missingWorklogExposureCents: c.missingWorklogExposureCents
      };
    });

    var totalUnbilledMinutes = totalNonBillableMinutes + totalCapOverrunMinutes;
    var totalLoggedLeakageCents = totalNonBillableLeakageCents + totalCapOverrunLeakageCents;
    var annualizedLeakageCents = totalLoggedLeakageCents * 12;
    var billableCaptureBps = computeBasisPoints(totalInvoicableMinutes, totalLoggedMinutes);
    var unbilledLeakageBps = computeBasisPoints(totalUnbilledMinutes, totalLoggedMinutes);
    var trueNetMarginCents = totalInvoicableRevenueCents - totalEngineerCostCents;
    var trueNetMarginBps = totalInvoicableRevenueCents > 0
      ? computeBasisPoints(trueNetMarginCents, totalInvoicableRevenueCents)
      : 0;

    var seatPlan = calculatePulseEstimate({
      seats: activeSeats,
      billableMinutesPerSeat: 600,
      hourlyRateDollars: 150,
      currency: currency
    });

    // Overall Audit Verdict Classification
    var verdictBadge = 'AUDITED & HEALTHY';
    var verdictTone = 'trust';
    var verdictHeadline =
      'High-margin audited sprint: ' +
      formatBps(billableCaptureBps) +
      ' billable capture, ' +
      String(missingIssues.length) +
      ' missing worklogs, ' +
      formatBps(trueNetMarginBps) +
      ' true net margin.';

    if (totalLoggedMinutes === 0) {
      verdictBadge = 'NO WORKLOGS';
      verdictTone = 'warn';
      verdictHeadline = 'No worklog entries found in JSON payload. Load one of the 3 presets or add worklogs[].';
    } else if (unbilledLeakageBps >= 1000 || totalCapOverrunMinutes > 0) {
      verdictBadge = 'CRITICAL LEAKAGE';
      verdictTone = 'danger';
      verdictHeadline =
        formatBps(unbilledLeakageBps) +
        ' unbilled scope creep & cap overrun (' +
        formatCents(totalLoggedLeakageCents, currency) +
        '/mo · ' +
        formatCents(annualizedLeakageCents, currency) +
        '/yr leaked).';
    } else if (peakBurnBps >= 9000) {
      verdictBadge = 'NEAR-OVERRUN ALERT';
      verdictTone = 'warn';
      verdictHeadline =
        (peakBurnClient ? peakBurnClient.clientName + ' at ' : 'Peak retainer at ') +
        formatBps(peakBurnBps) +
        ' burn (' +
        formatMinutesAsHours(peakBurnClient ? Math.max(0, peakBurnClient.remainingMinutes) : 0) +
        ' remaining) — trigger scope review now.';
    } else if (missingIssues.length > 0) {
      verdictBadge = 'CAPTURE GAPS';
      verdictTone = 'warn';
      verdictHeadline =
        String(missingIssues.length) +
        ' resolved Jira issue(s) missing worklogs (' +
        formatCents(totalMissingExposureCents, currency) +
        ' est. exposure).';
    }

    return {
      ok: true,
      schemaVersion: WORKBENCH_VERSION,
      generatedAt: new Date().toISOString(),
      agencyName: agencyName,
      currency: currency,
      billingPeriod: billingPeriod,
      activeSeats: activeSeats,
      verdict: {
        badge: verdictBadge,
        tone: verdictTone,
        headline: verdictHeadline
      },
      summary: {
        totalLoggedMinutes: totalLoggedMinutes,
        billableLoggedMinutes: totalBillableLoggedMinutes,
        invoicableMinutes: totalInvoicableMinutes,
        nonBillableMinutes: totalNonBillableMinutes,
        capOverrunMinutes: totalCapOverrunMinutes,
        unbilledTotalMinutes: totalUnbilledMinutes,
        billableCaptureBps: billableCaptureBps,
        unbilledLeakageBps: unbilledLeakageBps,
        invoicableRevenueCents: totalInvoicableRevenueCents,
        nonBillableLeakageCents: totalNonBillableLeakageCents,
        capOverrunLeakageCents: totalCapOverrunLeakageCents,
        totalLoggedLeakageCents: totalLoggedLeakageCents,
        annualizedLeakageCents: annualizedLeakageCents,
        engineerCostCents: totalEngineerCostCents,
        trueNetMarginCents: trueNetMarginCents,
        trueNetMarginBps: trueNetMarginBps,
        peakBurnBps: peakBurnBps,
        peakBurnClient: peakBurnClient,
        missingWorklogCount: missingIssues.length,
        missingWorklogExposureCents: totalMissingExposureCents,
        forgeLicenseMonthlyCents: seatPlan.marketplaceMonthlyCents,
        forgeLicenseTier: seatPlan.tierLabel
      },
      clients: clients,
      entries: evaluatedEntries,
      missingWorklogIssues: missingIssues
    };
  }

  function buildAuditJsonReport(audit, presetLabel) {
    var cur = audit.currency || 'USD';
    return {
      schemaVersion: WORKBENCH_VERSION,
      product: 'Jira Worklog Pulse — Agency Billable Leakage & Retainer Burn Workbench',
      runsOnAtlassian: true,
      zeroDataEgress: true,
      license: 'MIT Open Source',
      generatedAt: audit.generatedAt || new Date().toISOString(),
      agencyName: audit.agencyName,
      billingPeriod: audit.billingPeriod,
      presetLabel: presetLabel || 'Custom Worklog JSON Audit',
      currency: cur,
      links: {
        repository: 'https://github.com/NGrey9/jira-worklog-pulse',
        liveWorkbench: 'https://ngrey9.github.io/jira-worklog-pulse/',
        studio: 'https://ngrey9.github.io/veristack-studio/'
      },
      verdict: audit.verdict,
      summary: {
        totalLoggedHours: formatMinutesAsHours(audit.summary.totalLoggedMinutes),
        invoicableHours: formatMinutesAsHours(audit.summary.invoicableMinutes),
        unbilledScopeAndOverrunHours: formatMinutesAsHours(audit.summary.unbilledTotalMinutes),
        billableCaptureRate: formatBps(audit.summary.billableCaptureBps),
        unbilledLeakageRate: formatBps(audit.summary.unbilledLeakageBps),
        invoicableRevenue: formatCents(audit.summary.invoicableRevenueCents, cur),
        monthlyLeakage: formatCents(audit.summary.totalLoggedLeakageCents, cur),
        annualizedLeakage: formatCents(audit.summary.annualizedLeakageCents, cur),
        engineerDeliveryCost: formatCents(audit.summary.engineerCostCents, cur),
        trueNetMargin: formatCents(audit.summary.trueNetMarginCents, cur),
        trueNetMarginRate: formatBps(audit.summary.trueNetMarginBps),
        peakClientRetainerBurn: formatBps(audit.summary.peakBurnBps),
        missingWorklogCount: audit.summary.missingWorklogCount,
        missingWorklogExposure: formatCents(audit.summary.missingWorklogExposureCents, cur)
      },
      clients: audit.clients,
      entries: audit.entries,
      missingWorklogIssues: audit.missingWorklogIssues
    };
  }

  /**
   * Generates a standalone Printable Client Utilization & Retainer Audit Report (.html).
   * - Strict CSP: script-src 'none', object-src 'none', base-uri 'none', form-action 'none'.
   * - Zero inline style attributes, zero event handlers, 100% escapeHtml on every dynamic value.
   */
  function buildAuditPrintableHtml(audit, presetLabel) {
    var report = buildAuditJsonReport(audit, presetLabel);
    var cur = audit.currency || 'USD';

    var clientRowsHtml = audit.clients.length === 0
      ? '<tr><td colspan="8">No client retainers in payload.</td></tr>'
      : audit.clients
          .map(function (c) {
            var pillClass =
              c.burnTone === 'danger'
                ? 'pill-danger'
                : c.burnTone === 'warn'
                  ? 'pill-amber'
                  : c.burnTone === 'trust'
                    ? 'pill-emerald'
                    : 'pill-sky';
            return (
              '<tr>' +
              '<td><strong>' + escapeHtml(c.clientName) + '</strong><br><span class="sub">' + escapeHtml(c.projectKey) + '</span></td>' +
              '<td class="num">' + escapeHtml(c.capMinutes > 0 ? formatMinutesAsHours(c.capMinutes) : 'T&M') + '</td>' +
              '<td class="num">' + escapeHtml(formatMinutesAsHours(c.invoicableMinutes)) + ' / ' + escapeHtml(formatMinutesAsHours(c.unbilledTotalMinutes)) + '</td>' +
              '<td class="num">' + escapeHtml(c.capMinutes > 0 ? formatBps(c.burnBps) : '—') + '</td>' +
              '<td><span class="pill ' + pillClass + '">' + escapeHtml(c.burnStatus) + '</span></td>' +
              '<td class="num">' + escapeHtml(formatCents(c.invoicableRevenueCents, cur)) + '</td>' +
              '<td class="num">' + escapeHtml(formatCents(c.engineerCostCents, cur)) + '</td>' +
              '<td class="num"><strong>' + escapeHtml(formatCents(c.netMarginCents, cur)) + '</strong> (' + escapeHtml(formatBps(c.netMarginBps)) + ')</td>' +
              '</tr>'
            );
          })
          .join('\n');

    var entryRowsHtml = audit.entries.length === 0
      ? '<tr><td colspan="7">No worklog entries audited.</td></tr>'
      : audit.entries
          .map(function (e) {
            var pillClass =
              e.auditSeverity === 'danger'
                ? 'pill-danger'
                : e.auditSeverity === 'warn'
                  ? 'pill-amber'
                  : 'pill-emerald';
            return (
              '<tr>' +
              '<td><code>' + escapeHtml(e.issueKey) + '</code></td>' +
              '<td>' + escapeHtml(e.userDisplayName) + ' (' + escapeHtml(e.billingRole) + ')</td>' +
              '<td class="num">' + escapeHtml(formatMinutesAsHours(e.durationMinutes)) + '</td>' +
              '<td>' + escapeHtml(e.billable ? 'Yes' : 'No') + '</td>' +
              '<td class="num">' + escapeHtml(formatCents(e.invoicableRevenueCents, cur)) + '</td>' +
              '<td class="num">' + escapeHtml(formatCents(e.leakedRevenueCents, cur)) + '</td>' +
              '<td><span class="pill ' + pillClass + '">' + escapeHtml(e.auditFlag) + '</span><br><span class="sub">' + escapeHtml(e.description) + '</span></td>' +
              '</tr>'
            );
          })
          .join('\n');

    var missingHtml = audit.missingWorklogIssues.length === 0
      ? '<div class="ok-box"><strong>0 Missing Worklogs</strong> — Every resolved Jira issue in this audit cycle has recorded time.</div>'
      : '<table><thead><tr><th>Issue Key</th><th>Project</th><th>Assignee</th><th>Status</th><th>Est. Unlogged</th><th>Est. Exposure</th><th>Summary</th></tr></thead><tbody>' +
        audit.missingWorklogIssues
          .map(function (m) {
            return (
              '<tr>' +
              '<td><code>' + escapeHtml(m.issueKey) + '</code></td>' +
              '<td>' + escapeHtml(m.projectKey) + '</td>' +
              '<td>' + escapeHtml(m.assignee) + '</td>' +
              '<td>' + escapeHtml(m.status) + '</td>' +
              '<td class="num">' + escapeHtml(formatMinutesAsHours(m.estimatedMinutes)) + '</td>' +
              '<td class="num">' + escapeHtml(formatCents(m.estimatedExposureCents, cur)) + '</td>' +
              '<td>' + escapeHtml(m.summary) + '</td>' +
              '</tr>'
            );
          })
          .join('\n') +
        '</tbody></table>';

    var heroBoxClass =
      audit.verdict.tone === 'danger'
        ? 'hero-box hero-danger'
        : audit.verdict.tone === 'warn'
          ? 'hero-box hero-amber'
          : 'hero-box hero-emerald';

    return [
      '<!DOCTYPE html>',
      '<html lang="en">',
      '<head>',
      '  <meta charset="UTF-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      "  <meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none';\">",
      '  <title>Client Utilization &amp; Retainer Audit Report — ' + escapeHtml(report.agencyName) + '</title>',
      '  <style>',
      '    body{margin:0;padding:28px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#0f172a;background:#ffffff;line-height:1.55;}',
      '    .sheet{max-width:980px;margin:0 auto;}',
      '    .top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #cbd5e1;padding-bottom:16px;margin-bottom:18px;flex-wrap:wrap;}',
      '    .kicker{font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#0052cc;}',
      '    h1{margin:4px 0 6px;font-size:24px;}',
      '    h2{margin:24px 0 10px;font-size:16px;border-bottom:1px solid #e2e8f0;padding-bottom:6px;}',
      '    .meta,.sub{font-size:12.5px;color:#475569;}',
      '    .hero-box{text-align:right;min-width:190px;padding:12px 16px;border-radius:10px;border:2px solid #0052cc;background:#eff6ff;}',
      '    .hero-emerald{border-color:#059669;background:#ecfdf5;}',
      '    .hero-amber{border-color:#d97706;background:#fffbeb;}',
      '    .hero-danger{border-color:#dc2626;background:#fef2f2;}',
      '    .hero-num{font-size:26px;font-weight:800;line-height:1.1;color:#0f172a;}',
      '    .hero-lbl{font-size:12px;font-weight:700;color:#334155;}',
      '    .verdict{padding:11px 14px;border-radius:8px;background:#f8fafc;border:1px solid #cbd5e1;font-weight:600;margin-bottom:16px;}',
      '    .kpi-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:18px;}',
      '    .kpi{border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;background:#f8fafc;}',
      '    .kpi-l{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#475569;font-weight:700;}',
      '    .kpi-v{font-size:18px;font-weight:800;color:#0f172a;margin:3px 0 2px;}',
      '    .kpi-s{font-size:12px;color:#475569;}',
      '    .ok-box{padding:12px 14px;border-radius:8px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;}',
      '    table{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:8px;}',
      '    th,td{text-align:left;padding:8px 9px;border-bottom:1px solid #e2e8f0;vertical-align:top;}',
      '    th{background:#f1f5f9;font-size:11px;text-transform:uppercase;color:#475569;}',
      '    code{background:#f1f5f9;padding:2px 5px;border-radius:4px;font-size:12px;}',
      '    .num{font-variant-numeric:tabular-nums;white-space:nowrap;}',
      '    .pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;white-space:nowrap;}',
      '    .pill-emerald{background:#d1fae5;color:#065f46;}',
      '    .pill-sky{background:#e0f2fe;color:#075985;}',
      '    .pill-amber{background:#fef3c7;color:#92400e;}',
      '    .pill-danger{background:#fee2e2;color:#991b1b;}',
      '    .footer{margin-top:28px;padding-top:14px;border-top:1px solid #e2e8f0;font-size:12.5px;color:#475569;}',
      '    @media (max-width:720px){.kpi-grid{grid-template-columns:1fr 1fr;}}',
      '  </style>',
      '</head>',
      '<body>',
      '  <main class="sheet">',
      '    <div class="top">',
      '      <div>',
      '        <div class="kicker">Jira Worklog Pulse v' + escapeHtml(WORKBENCH_VERSION) + ' · Client Utilization &amp; Retainer Audit Report</div>',
      '        <h1>' + escapeHtml(report.agencyName) + '</h1>',
      '        <div class="meta">Period: ' + escapeHtml(report.billingPeriod) + ' · Scenario: ' + escapeHtml(report.presetLabel) + ' · Generated: ' + escapeHtml(report.generatedAt) + ' · Runs on Atlassian Zero-Egress</div>',
      '      </div>',
      '      <div class="' + heroBoxClass + '">',
      '        <div class="hero-lbl">' + escapeHtml(audit.verdict.badge) + '</div>',
      '        <div class="hero-num">' + escapeHtml(report.summary.billableCaptureRate) + '</div>',
      '        <div class="hero-lbl">Billable Capture · True Margin ' + escapeHtml(report.summary.trueNetMarginRate) + '</div>',
      '      </div>',
      '    </div>',
      '    <div class="verdict">' + escapeHtml(audit.verdict.headline) + '</div>',
      '    <div class="kpi-grid">',
      '      <div class="kpi"><div class="kpi-l">Unbilled Leakage / Mo</div><div class="kpi-v">' + escapeHtml(report.summary.monthlyLeakage) + '</div><div class="kpi-s">Annualized: ' + escapeHtml(report.summary.annualizedLeakage) + '</div></div>',
      '      <div class="kpi"><div class="kpi-l">Peak Retainer Burn</div><div class="kpi-v">' + escapeHtml(report.summary.peakClientRetainerBurn) + '</div><div class="kpi-s">' + escapeHtml(audit.summary.peakBurnClient ? audit.summary.peakBurnClient.clientName : 'No capped retainers') + '</div></div>',
      '      <div class="kpi"><div class="kpi-l">True Net Margin</div><div class="kpi-v">' + escapeHtml(report.summary.trueNetMargin) + '</div><div class="kpi-s">Rev ' + escapeHtml(report.summary.invoicableRevenue) + ' − Cost ' + escapeHtml(report.summary.engineerDeliveryCost) + '</div></div>',
      '      <div class="kpi"><div class="kpi-l">Missing Worklogs</div><div class="kpi-v">' + escapeHtml(String(report.summary.missingWorklogCount)) + ' issue(s)</div><div class="kpi-s">Exposure: ' + escapeHtml(report.summary.missingWorklogExposure) + '</div></div>',
      '    </div>',
      '    <h2>1. Client Retainer Burn &amp; True Delivery Margin</h2>',
      '    <table><thead><tr><th>Client / Project</th><th>Cap</th><th>Billable / Unbilled</th><th>Burn %</th><th>Status</th><th>Invoicable Rev</th><th>Engineer Cost</th><th>True Margin</th></tr></thead><tbody>',
      clientRowsHtml,
      '    </tbody></table>',
      '    <h2>2. Audited Jira Worklog Entries (' + escapeHtml(String(audit.entries.length)) + ')</h2>',
      '    <table><thead><tr><th>Issue</th><th>Engineer / Role</th><th>Logged</th><th>Billable</th><th>Invoicable</th><th>Leaked</th><th>Audit Flag &amp; Notes</th></tr></thead><tbody>',
      entryRowsHtml,
      '    </tbody></table>',
      '    <h2>3. Missing Worklogs Audit (' + escapeHtml(String(audit.missingWorklogIssues.length)) + ')</h2>',
      '    ' + missingHtml,
      '    <div class="footer">Generated 100% locally in-browser by <strong>Jira Worklog Pulse</strong> (MIT Open Source · <a href="https://github.com/NGrey9/jira-worklog-pulse">github.com/NGrey9/jira-worklog-pulse</a>). Need a custom Zero-Egress Atlassian Forge deployment? Visit <a href="https://ngrey9.github.io/veristack-studio/">VeriStack Studio</a>.</div>',
      '  </main>',
      '</body>',
      '</html>'
    ].join('\n');
  }

  function createEl(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function triggerFileDownload(filename, mimeType, content) {
    var blob = new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function initWorkbench() {
    var form = document.getElementById('workbench-form');
    var agencyInput = document.getElementById('audit-agency-name');
    var currencySelect = document.getElementById('audit-currency');
    var jsonInput = document.getElementById('audit-json-input');
    var presetNote = document.getElementById('wb-preset-note');
    var verdictEl = document.getElementById('wb-verdict');
    var summaryEl = document.getElementById('wb-summary');
    var clientsBody = document.getElementById('wb-clients-body');
    var worklogsBody = document.getElementById('wb-worklogs-body');
    var entriesMeta = document.getElementById('wb-entries-meta');
    var missingMeta = document.getElementById('wb-missing-meta');
    var missingBox = document.getElementById('wb-missing-box');
    if (!form || !jsonInput || !verdictEl || !summaryEl || !clientsBody || !worklogsBody || !missingBox) {
      return;
    }

    var presetButtons = Array.from(document.querySelectorAll('[data-preset]'));
    var activePresetKey = 'scope-creep';
    var latestAudit = null;

    function setActivePresetUi(presetKey) {
      activePresetKey = presetKey || '';
      presetButtons.forEach(function (btn) {
        var isActive = btn.getAttribute('data-preset') === activePresetKey;
        btn.classList.toggle('is-active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });
      if (presetNote) {
        var p = activePresetKey ? WORKBENCH_PRESETS[activePresetKey] : null;
        presetNote.textContent = p
          ? 'Loaded Preset: ' + p.label + ' — ' + p.summaryNote
          : 'Custom Jira Worklog JSON — Live offline BigInt audit active.';
      }
    }

    function loadPreset(presetKey) {
      var p = WORKBENCH_PRESETS[presetKey] || WORKBENCH_PRESETS['scope-creep'];
      if (agencyInput) agencyInput.value = p.payload.agencyName;
      if (currencySelect) currencySelect.value = p.payload.currency;
      jsonInput.value = JSON.stringify(p.payload, null, 2);
      setActivePresetUi(p.key);
      renderAudit();
    }

    function renderAudit() {
      var audit = auditAgencyWorklogs(jsonInput.value, {
        agencyName: agencyInput ? agencyInput.value : undefined,
        currency: currencySelect ? currencySelect.value : undefined
      });
      latestAudit = audit;

      if (!audit.ok) {
        verdictEl.className = 'verdict-banner verdict-danger';
        var errMain = createEl('div', 'verdict-main');
        errMain.appendChild(createEl('span', 'badge badge-danger', 'JSON INPUT ERROR'));
        errMain.appendChild(createEl('span', 'verdict-title', audit.error));
        verdictEl.replaceChildren(errMain);
        summaryEl.replaceChildren();

        var errClientTr = createEl('tr');
        var errClientTd = createEl('td', '', 'Fix JSON syntax above or click one of the 3 agency presets.');
        errClientTd.colSpan = 8;
        errClientTr.appendChild(errClientTd);
        clientsBody.replaceChildren(errClientTr);

        var errEntryTr = createEl('tr');
        var errEntryTd = createEl('td', '', 'No worklogs parsed due to invalid JSON input.');
        errEntryTd.colSpan = 8;
        errEntryTr.appendChild(errEntryTd);
        worklogsBody.replaceChildren(errEntryTr);

        missingBox.replaceChildren(
          createEl('div', 'empty-notice', 'Waiting for valid Jira worklog JSON payload.')
        );
        return;
      }

      var cur = audit.currency;
      var s = audit.summary;

      // 1. Verdict Banner
      var bannerToneClass =
        audit.verdict.tone === 'danger'
          ? ' verdict-danger'
          : audit.verdict.tone === 'warn'
            ? ' verdict-warn'
            : ' verdict-trust';
      var badgeToneClass =
        audit.verdict.tone === 'danger'
          ? 'badge-danger'
          : audit.verdict.tone === 'warn'
            ? 'badge-warn'
            : 'badge-trust';

      verdictEl.className = 'verdict-banner' + bannerToneClass;
      var vMain = createEl('div', 'verdict-main');
      vMain.appendChild(createEl('span', 'badge ' + badgeToneClass, audit.verdict.badge));
      vMain.appendChild(
        createEl('span', 'verdict-title', audit.agencyName + ' · ' + audit.verdict.headline)
      );
      var vMeta = createEl('div', 'verdict-metrics tabular');
      vMeta.appendChild(createEl('span', '', 'Logged: ' + formatMinutesAsHours(s.totalLoggedMinutes)));
      vMeta.appendChild(createEl('span', '', 'Capture: ' + formatBps(s.billableCaptureBps)));
      vMeta.appendChild(createEl('span', '', 'True Margin: ' + formatBps(s.trueNetMarginBps)));
      verdictEl.replaceChildren(vMain, vMeta);

      // 2. 6-Card Executive KPI Strip
      var kpis = [
        {
          label: 'Billable Capture Rate',
          value: formatBps(s.billableCaptureBps),
          detail:
            formatMinutesAsHours(s.invoicableMinutes) +
            ' invoicable / ' +
            formatMinutesAsHours(s.totalLoggedMinutes) +
            ' logged',
          tone: s.billableCaptureBps >= 9200 ? 'trust' : s.billableCaptureBps >= 8500 ? 'warn' : 'danger'
        },
        {
          label: 'Unbilled Scope Creep & Overrun / Mo',
          value: formatCents(s.totalLoggedLeakageCents, cur),
          detail:
            formatBps(s.unbilledLeakageBps) +
            ' unbilled (' +
            formatMinutesAsHours(s.unbilledTotalMinutes) +
            ') · Annualized: ' +
            formatCents(s.annualizedLeakageCents, cur),
          tone: s.totalLoggedLeakageCents === 0 ? 'trust' : s.unbilledLeakageBps >= 1000 ? 'danger' : 'warn'
        },
        {
          label: 'Peak Client Retainer Burn',
          value: s.peakBurnClient ? formatBps(s.peakBurnBps) : 'No Cap',
          detail: s.peakBurnClient
            ? s.peakBurnClient.clientName +
              ' (' +
              s.peakBurnClient.burnStatus +
              ' · ' +
              (s.peakBurnClient.remainingMinutes >= 0
                ? formatMinutesAsHours(s.peakBurnClient.remainingMinutes) + ' left'
                : formatMinutesAsHours(-s.peakBurnClient.remainingMinutes) + ' over cap') +
              ')'
            : 'All projects running Time & Materials',
          tone: s.peakBurnBps >= 9000 ? 'danger' : s.peakBurnBps >= 8000 ? 'warn' : 'trust'
        },
        {
          label: 'True Delivery Net Margin',
          value: formatCents(s.trueNetMarginCents, cur),
          detail:
            formatBps(s.trueNetMarginBps) +
            ' margin · Rev ' +
            formatCents(s.invoicableRevenueCents, cur) +
            ' − Cost ' +
            formatCents(s.engineerCostCents, cur),
          tone: s.trueNetMarginBps >= 4500 ? 'trust' : 'warn'
        },
        {
          label: 'Missing Worklog Issues',
          value: String(s.missingWorklogCount) + (s.missingWorklogCount === 1 ? ' Issue' : ' Issues'),
          detail:
            s.missingWorklogCount === 0
              ? '100% resolved-ticket time capture hygiene'
              : 'Est. uncaptured billing exposure: ' + formatCents(s.missingWorklogExposureCents, cur),
          tone: s.missingWorklogCount === 0 ? 'trust' : 'warn'
        },
        {
          label: 'Forge License vs. Leakage ROI',
          value: '$0.00 MIT / ' + formatCents(s.forgeLicenseMonthlyCents, 'USD') + ' Mkt',
          detail: s.forgeLicenseTier + ' (' + String(audit.activeSeats) + ' seats) · 0 External Egress',
          tone: 'blue'
        }
      ];

      var kpiNodes = kpis.map(function (k) {
        var card = createEl('div', 'wb-kpi wb-kpi-' + k.tone);
        card.appendChild(createEl('div', 'wb-kpi-label', k.label));
        card.appendChild(createEl('div', 'wb-kpi-value tabular', k.value));
        card.appendChild(createEl('div', 'wb-kpi-detail', k.detail));
        return card;
      });
      summaryEl.replaceChildren.apply(summaryEl, kpiNodes);

      // 3. Client Retainer Burn & True Margin Table
      if (audit.clients.length === 0) {
        var emptyC = createEl('tr');
        var emptyCTd = createEl('td', '', 'No clients found in JSON payload.');
        emptyCTd.colSpan = 8;
        emptyC.appendChild(emptyCTd);
        clientsBody.replaceChildren(emptyC);
      } else {
        var clientRows = audit.clients.map(function (c) {
          var tr = createEl('tr');
          var nameTd = createEl('td');
          nameTd.appendChild(createEl('strong', '', c.clientName));
          nameTd.appendChild(createEl('div', 'cell-sub', c.projectKey));
          tr.appendChild(nameTd);

          tr.appendChild(
            createEl('td', 'tabular', c.capMinutes > 0 ? formatMinutesAsHours(c.capMinutes) : 'T&M')
          );
          tr.appendChild(
            createEl(
              'td',
              'tabular',
              formatMinutesAsHours(c.invoicableMinutes) + ' / ' + formatMinutesAsHours(c.unbilledTotalMinutes)
            )
          );
          tr.appendChild(
            createEl('td', 'tabular cell-strong', c.capMinutes > 0 ? formatBps(c.burnBps) : '—')
          );

          var statusTd = createEl('td');
          statusTd.appendChild(
            createEl(
              'span',
              'badge badge-' + (c.burnTone === 'danger' ? 'danger' : c.burnTone === 'warn' ? 'warn' : c.burnTone === 'trust' ? 'trust' : 'blue'),
              c.burnStatus
            )
          );
          tr.appendChild(statusTd);

          tr.appendChild(createEl('td', 'tabular', formatCents(c.invoicableRevenueCents, cur)));
          tr.appendChild(createEl('td', 'tabular', formatCents(c.engineerCostCents, cur)));

          var marginTd = createEl('td', 'tabular');
          marginTd.appendChild(
            createEl('strong', c.netMarginBps >= 4500 ? 'text-trust' : '', formatCents(c.netMarginCents, cur))
          );
          marginTd.appendChild(createEl('div', 'cell-sub', formatBps(c.netMarginBps) + ' margin'));
          tr.appendChild(marginTd);
          return tr;
        });
        clientsBody.replaceChildren.apply(clientsBody, clientRows);
      }

      // 4. Worklog Entries & Scope Creep Ledger
      if (entriesMeta) {
        entriesMeta.textContent =
          String(audit.entries.length) +
          ' worklog entries · ' +
          formatCents(s.nonBillableLeakageCents, cur) +
          ' non-billable + ' +
          formatCents(s.capOverrunLeakageCents, cur) +
          ' cap overrun';
      }

      if (audit.entries.length === 0) {
        var emptyW = createEl('tr');
        var emptyWTd = createEl('td', '', 'No worklog entries found in payload.');
        emptyWTd.colSpan = 8;
        emptyW.appendChild(emptyWTd);
        worklogsBody.replaceChildren(emptyW);
      } else {
        var entryRows = audit.entries.map(function (e) {
          var tr = createEl('tr');
          var keyTd = createEl('td');
          keyTd.appendChild(createEl('code', '', e.issueKey));
          tr.appendChild(keyTd);

          tr.appendChild(createEl('td', '', e.projectKey));

          var engTd = createEl('td');
          engTd.appendChild(createEl('div', '', e.userDisplayName));
          engTd.appendChild(createEl('div', 'cell-sub', e.billingRole));
          tr.appendChild(engTd);

          tr.appendChild(createEl('td', 'tabular', formatMinutesAsHours(e.durationMinutes)));
          tr.appendChild(createEl('td', '', e.billable ? 'Billable' : 'Non-Billable'));

          var rateTd = createEl('td', 'tabular');
          rateTd.appendChild(createEl('div', '', formatCents(e.hourlyRateCents, cur) + '/hr'));
          rateTd.appendChild(createEl('div', 'cell-sub', 'Cost ' + formatCents(e.engineerCostRateCents, cur) + '/hr'));
          tr.appendChild(rateTd);

          var amtTd = createEl('td', 'tabular');
          amtTd.appendChild(createEl('div', '', formatCents(e.invoicableRevenueCents, cur)));
          if (e.leakedRevenueCents > 0) {
            amtTd.appendChild(
              createEl('div', 'cell-sub text-danger', '-' + formatCents(e.leakedRevenueCents, cur) + ' leaked')
            );
          }
          tr.appendChild(amtTd);

          var flagTd = createEl('td');
          var flagClass =
            e.auditSeverity === 'danger'
              ? 'badge-danger'
              : e.auditSeverity === 'warn'
                ? 'badge-warn'
                : 'badge-trust';
          flagTd.appendChild(createEl('span', 'badge ' + flagClass, e.auditFlag));
          flagTd.appendChild(createEl('div', 'cell-sub', e.description));
          tr.appendChild(flagTd);
          return tr;
        });
        worklogsBody.replaceChildren.apply(worklogsBody, entryRows);
      }

      // 5. Missing Worklog Issues Panel
      if (missingMeta) {
        missingMeta.textContent =
          String(audit.missingWorklogIssues.length) +
          ' resolved Jira ticket(s) with 0 logged minutes';
      }

      if (audit.missingWorklogIssues.length === 0) {
        var okBox = createEl('div', 'wb-ok-box');
        okBox.appendChild(
          createEl('strong', '', '0 Missing Worklogs — 100% Sprint Hygiene Verified.')
        );
        okBox.appendChild(
          createEl(
            'p',
            '',
            'Every completed Jira issue in this billing cycle carries logged worklogs and passed SOX lock readiness.'
          )
        );
        missingBox.replaceChildren(okBox);
      } else {
        var wrap = createEl('div', 'table-wrap');
        var tbl = createEl('table', 'data-table');
        var thead = createEl('thead');
        var htr = createEl('tr');
        ['Issue Key', 'Project', 'Assignee', 'Status', 'Est. Unlogged', 'Est. Exposure', 'Summary'].forEach(
          function (col) {
            htr.appendChild(createEl('th', '', col));
          }
        );
        thead.appendChild(htr);
        tbl.appendChild(thead);

        var tbody = createEl('tbody');
        audit.missingWorklogIssues.forEach(function (m) {
          var tr = createEl('tr');
          var ktd = createEl('td');
          ktd.appendChild(createEl('code', '', m.issueKey));
          tr.appendChild(ktd);
          tr.appendChild(createEl('td', '', m.projectKey));
          tr.appendChild(createEl('td', '', m.assignee));
          var stTd = createEl('td');
          stTd.appendChild(createEl('span', 'badge badge-warn', m.status));
          tr.appendChild(stTd);
          tr.appendChild(createEl('td', 'tabular', formatMinutesAsHours(m.estimatedMinutes)));
          tr.appendChild(createEl('td', 'tabular text-danger', formatCents(m.estimatedExposureCents, cur)));
          tr.appendChild(createEl('td', '', m.summary));
          tbody.appendChild(tr);
        });
        tbl.appendChild(tbody);
        wrap.appendChild(tbl);
        missingBox.replaceChildren(wrap);
      }
    }

    presetButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-preset');
        if (key && WORKBENCH_PRESETS[key]) {
          loadPreset(key);
        }
      });
    });

    var resetBtn = document.getElementById('btn-reset-workbench');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        loadPreset(activePresetKey || 'scope-creep');
      });
    }

    var formatBtn = document.getElementById('btn-format-json');
    if (formatBtn) {
      formatBtn.addEventListener('click', function () {
        try {
          var obj = JSON.parse(jsonInput.value);
          jsonInput.value = JSON.stringify(obj, null, 2);
          renderAudit();
        } catch (err) {
          renderAudit();
        }
      });
    }

    var exportJsonBtn = document.getElementById('btn-export-audit-json');
    if (exportJsonBtn) {
      exportJsonBtn.addEventListener('click', function () {
        if (!latestAudit || !latestAudit.ok) return;
        var label = activePresetKey && WORKBENCH_PRESETS[activePresetKey]
          ? WORKBENCH_PRESETS[activePresetKey].label
          : 'Custom Worklog JSON Audit';
        var doc = buildAuditJsonReport(latestAudit, label);
        triggerFileDownload(
          'jira-worklog-pulse-retainer-audit.json',
          'application/json;charset=utf-8',
          JSON.stringify(doc, null, 2)
        );
      });
    }

    var exportHtmlBtn = document.getElementById('btn-export-audit-html');
    if (exportHtmlBtn) {
      exportHtmlBtn.addEventListener('click', function () {
        if (!latestAudit || !latestAudit.ok) return;
        var label = activePresetKey && WORKBENCH_PRESETS[activePresetKey]
          ? WORKBENCH_PRESETS[activePresetKey].label
          : 'Custom Worklog JSON Audit';
        var htmlDoc = buildAuditPrintableHtml(latestAudit, label);
        triggerFileDownload(
          'jira-worklog-pulse-retainer-audit.html',
          'text/html;charset=utf-8',
          htmlDoc
        );
      });
    }

    var printBtn = document.getElementById('btn-print-audit');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        window.print();
      });
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      renderAudit();
    });

    jsonInput.addEventListener('input', function () {
      setActivePresetUi('');
      renderAudit();
    });
    if (agencyInput) {
      agencyInput.addEventListener('input', function () {
        renderAudit();
      });
    }
    if (currencySelect) {
      currencySelect.addEventListener('change', function () {
        renderAudit();
      });
    }

    // Load default Software Agency 18% Scope Creep preset on page load
    loadPreset('scope-creep');
  }

  function initDom() {
    if (typeof document === 'undefined') return;

    var toggle = document.getElementById('nav-toggle');
    var nav = document.getElementById('primary-nav');
    if (toggle && nav) {
      toggle.addEventListener('click', function () {
        var isOpen = nav.classList.toggle('is-open');
        toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
      nav.addEventListener('click', function (ev) {
        if (ev.target && ev.target.tagName === 'A' && nav.classList.contains('is-open')) {
          nav.classList.remove('is-open');
          toggle.setAttribute('aria-expanded', 'false');
        }
      });
    }

    initWorkbench();

    var seatsEl = document.getElementById('est-seats');
    var minsEl = document.getElementById('est-minutes');
    var rateEl = document.getElementById('est-rate');
    var currEl = document.getElementById('est-currency');
    if (!seatsEl || !minsEl || !rateEl || !currEl) return;

    var outHours = document.getElementById('out-hours');
    var outRate = document.getElementById('out-rate');
    var outBillable = document.getElementById('out-billable');
    var outTier = document.getElementById('out-tier');
    var outMarketplace = document.getElementById('out-marketplace');
    var outSelfHost = document.getElementById('out-selfhost');

    function render() {
      var res = calculatePulseEstimate({
        seats: seatsEl.value,
        billableMinutesPerSeat: minsEl.value,
        hourlyRateDollars: rateEl.value,
        currency: currEl.value
      });
      if (outHours) outHours.textContent = res.totalHoursFormatted + ' (' + res.totalMinutes + ' min)';
      if (outRate) outRate.textContent = res.hourlyRateFormatted;
      if (outBillable) outBillable.textContent = res.totalBillableFormatted;
      if (outTier) outTier.textContent = res.tierLabel;
      if (outMarketplace) outMarketplace.textContent = res.marketplaceMonthlyFormatted;
      if (outSelfHost) outSelfHost.textContent = res.selfHostedFormatted;
    }

    ['change', 'input'].forEach(function (evt) {
      seatsEl.addEventListener(evt, render);
      minsEl.addEventListener(evt, render);
      rateEl.addEventListener(evt, render);
      currEl.addEventListener(evt, render);
    });

    render();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initDom);
    } else {
      initDom();
    }
  }

  return {
    WORKBENCH_VERSION: WORKBENCH_VERSION,
    WORKBENCH_PRESETS: WORKBENCH_PRESETS,
    escapeHtml: escapeHtml,
    calculateAmountCents: calculateAmountCents,
    computeBasisPoints: computeBasisPoints,
    formatBps: formatBps,
    formatMinutesAsHours: formatMinutesAsHours,
    formatCents: formatCents,
    calculatePulseEstimate: calculatePulseEstimate,
    auditAgencyWorklogs: auditAgencyWorklogs,
    buildAuditJsonReport: buildAuditJsonReport,
    buildAuditPrintableHtml: buildAuditPrintableHtml
  };
});
