/* Worklog & SLA Pulse — Zero-Egress Custom UI Client
 * Runs inside Atlassian Forge Custom UI (via Forge Bridge) OR local preview server.
 */

(function () {
  'use strict';

  const state = {
    activeView: 'issue',
    actorAccountId: 'acct-dev-1',
    selectedIssueKey: 'ACME-101',
    projectKey: undefined,
    forgeRuntime: false,
    teamSla: null,
    currentTimesheetId: null
  };

  const els = {
    roleSwitcher: document.querySelector('.role-switcher'),
    actorSelect: document.getElementById('actor-select'),
    issueSelect: document.getElementById('issue-select'),
    toast: document.getElementById('toast'),
    tabs: Array.from(document.querySelectorAll('.tab')),
    views: {
      issue: document.getElementById('view-issue'),
      timesheet: document.getElementById('view-timesheet'),
      sla: document.getElementById('view-sla')
    },
    issueSlaBadge: document.getElementById('issue-sla-badge'),
    issueSlaPercent: document.getElementById('issue-sla-percent'),
    issueSlaBar: document.getElementById('issue-sla-bar'),
    issueElapsedMin: document.getElementById('issue-elapsed-min'),
    issueTargetMin: document.getElementById('issue-target-min'),
    issuePausedMin: document.getElementById('issue-paused-min'),
    issueCurrentStatus: document.getElementById('issue-current-status'),
    issueStatusBreakdown: document.getElementById('issue-status-breakdown'),
    btnToggleTimer: document.getElementById('btn-toggle-timer'),
    timerStatusText: document.getElementById('timer-status-text'),
    logWorkForm: document.getElementById('log-work-form'),
    wlMinutes: document.getElementById('wl-minutes'),
    wlBillable: document.getElementById('wl-billable'),
    wlDescription: document.getElementById('wl-description'),
    issueWorklogsBody: document.getElementById('issue-worklogs-body'),
    myTimesheetSummary: document.getElementById('my-timesheet-summary'),
    timesheetEntriesBody: document.getElementById('timesheet-entries-body'),
    approvalQueueBody: document.getElementById('approval-queue-body'),
    btnSubmitTs: document.getElementById('btn-submit-ts'),
    btnExportCsvTs: document.getElementById('btn-export-csv-ts'),
    teamKpiStrip: document.getElementById('team-kpi-strip'),
    teamSlaBody: document.getElementById('team-sla-body'),
    billingProjectBody: document.getElementById('billing-project-body'),
    bottlenecksBody: document.getElementById('bottlenecks-body'),
    btnExportSlaCsv: document.getElementById('btn-export-sla-csv'),
    btnExportBillingCsv: document.getElementById('btn-export-billing-csv'),
    btnExportBillingJson: document.getElementById('btn-export-billing-json')
  };

  function showToast(message, kind) {
    els.toast.textContent = message;
    els.toast.className = 'toast' + (kind ? ' ' + kind : '');
    window.clearTimeout(showToast._timer);
    showToast._timer = window.setTimeout(function () {
      els.toast.classList.add('hidden');
    }, 4200);
  }

  function formatMinutes(minutes) {
    const abs = Math.abs(Math.round(minutes || 0));
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    const prefix = minutes < 0 ? '-' : '';
    return h > 0 ? prefix + h + 'h ' + m + 'm' : prefix + m + 'm';
  }

  function formatMoney(cents, currency) {
    const sym = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '$';
    const val = (Math.abs(cents || 0) / 100).toFixed(2);
    return (cents < 0 ? '-' : '') + sym + val;
  }

  function slaClass(slaState) {
    switch (slaState) {
      case 'BREACHED': return 'sla-breached';
      case 'AT_RISK': return 'sla-at-risk';
      case 'PAUSED': return 'sla-paused';
      case 'MET': return 'sla-met';
      case 'NOT_STARTED': return 'sla-not-started';
      default: return 'sla-on-track';
    }
  }

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function makeCell(text) {
    const td = document.createElement('td');
    td.textContent = String(text ?? '');
    return td;
  }

  function downloadBlob(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function hasNativeForgeBridge() {
    return Boolean(
      window.__bridge && typeof window.__bridge.callBridge === 'function'
    );
  }

  function hasCustomForgeBridge() {
    return Boolean(
      window.__FORGE_BRIDGE__ && typeof window.__FORGE_BRIDGE__.invoke === 'function'
    );
  }

  async function invokeResolver(functionKey, payload) {
    const safePayload = payload || {};

    // 1. Real Atlassian Forge Custom UI runtime (`window.__bridge.callBridge`)
    if (hasNativeForgeBridge()) {
      return window.__bridge.callBridge('invoke', {
        functionKey: functionKey,
        payload: safePayload
      });
    }

    // 2. Optional bundled `@forge/bridge` shim (`window.__FORGE_BRIDGE__.invoke`)
    if (hasCustomForgeBridge()) {
      return window.__FORGE_BRIDGE__.invoke(functionKey, safePayload);
    }

    // 3. Local preview server (`npm run preview`) — relative same-origin endpoint only (zero external egress)
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      const response = await fetch('./api/invoke', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Pulse-Actor': state.actorAccountId
        },
        body: JSON.stringify({
          functionKey: functionKey,
          payload: safePayload
        })
      });
      const body = await response.json();
      if (!response.ok) {
        throw new Error(body.error || 'Resolver call failed');
      }
      return body.result;
    }

    // 4. Offline file:// preview fallback
    throw new Error('Run "npm run preview" to interact with the live local Forge resolver engine.');
  }

  function applyViewVisibility(viewName) {
    state.activeView = viewName;
    els.tabs.forEach(function (btn) {
      const active = btn.dataset.view === viewName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    Object.keys(els.views).forEach(function (key) {
      els.views[key].classList.toggle('hidden', key !== viewName);
    });
  }

  function switchView(viewName) {
    applyViewVisibility(viewName);
    refreshAll();
  }

  async function bootstrapRuntimeContext() {
    if (!hasNativeForgeBridge()) {
      state.forgeRuntime = false;
      return;
    }

    state.forgeRuntime = true;
    if (els.roleSwitcher) {
      els.roleSwitcher.classList.add('hidden');
    }

    try {
      const ctx = await window.__bridge.callBridge('getContext');
      if (ctx && typeof ctx === 'object') {
        if (ctx.accountId) {
          state.actorAccountId = ctx.accountId;
        }
        const ext = ctx.extension;
        if (ext && typeof ext === 'object') {
          if (ext.issue && ext.issue.key) {
            state.selectedIssueKey = ext.issue.key;
          }
          if (ext.project && ext.project.key) {
            state.projectKey = ext.project.key;
          }
          if (ext.type === 'jira:projectPage') {
            applyViewVisibility('timesheet');
          } else if (ext.type === 'jira:globalPage') {
            applyViewVisibility('sla');
          } else if (ext.type === 'jira:issuePanel') {
            applyViewVisibility('issue');
          }
        }
      }
    } catch {
      // Proceed cleanly with default panel view if host context is unavailable
    }
  }

  async function loadTeamSla() {
    const query = state.projectKey ? { projectKey: state.projectKey } : {};
    const summary = await invokeResolver('getTeamSlaSummary', query);
    state.teamSla = summary;

    // Populate issue selector
    const existingSelection = state.selectedIssueKey;
    clearNode(els.issueSelect);
    summary.evaluations.forEach(function (ev) {
      const opt = document.createElement('option');
      opt.value = ev.issueKey;
      opt.textContent = ev.issueKey + ' — ' + (ev.summary || ev.issueType);
      els.issueSelect.appendChild(opt);
    });
    if (summary.evaluations.some(function (e) { return e.issueKey === existingSelection; })) {
      els.issueSelect.value = existingSelection;
    } else if (summary.evaluations.length > 0) {
      state.selectedIssueKey = summary.evaluations[0].issueKey;
      els.issueSelect.value = state.selectedIssueKey;
    }

    // Render KPI strip
    clearNode(els.teamKpiStrip);
    const kpis = [
      { label: 'Tracked Issues', value: summary.totalIssues },
      { label: 'Breached (>100%)', value: summary.counts.BREACHED + ' (' + summary.breachRatePercent + '%)' },
      { label: 'At Risk (>=80%)', value: summary.counts.AT_RISK },
      { label: 'Paused (Waiting)', value: summary.counts.PAUSED },
      { label: 'Avg Business Elapsed', value: formatMinutes(summary.averageElapsedBusinessMinutes) }
    ];
    kpis.forEach(function (k) {
      const box = document.createElement('div');
      box.className = 'kpi-box';
      const lbl = document.createElement('div');
      lbl.className = 'kpi-label';
      lbl.textContent = k.label;
      const val = document.createElement('div');
      val.className = 'kpi-val';
      val.textContent = String(k.value);
      box.appendChild(lbl);
      box.appendChild(val);
      els.teamKpiStrip.appendChild(box);
    });

    // Render Team SLA Table
    clearNode(els.teamSlaBody);
    summary.evaluations.forEach(function (ev) {
      const tr = document.createElement('tr');
      tr.appendChild(makeCell(ev.issueKey));
      tr.appendChild(makeCell(ev.currentStatus));

      const stateTd = document.createElement('td');
      const pill = document.createElement('span');
      pill.className = 'sla-pill ' + slaClass(ev.state);
      pill.textContent = ev.state;
      stateTd.appendChild(pill);
      tr.appendChild(stateTd);

      tr.appendChild(
        makeCell(
          formatMinutes(ev.elapsedBusinessMinutes) + ' / ' + formatMinutes(ev.targetBusinessMinutes)
        )
      );
      tr.appendChild(makeCell(ev.percentConsumed.toFixed(1) + '%'));
      els.teamSlaBody.appendChild(tr);
    });

    // Render bottlenecks
    clearNode(els.bottlenecksBody);
    summary.bottlenecks.forEach(function (bn) {
      const tr = document.createElement('tr');
      tr.appendChild(makeCell(bn.status));
      tr.appendChild(makeCell(bn.issueCount));
      tr.appendChild(makeCell(formatMinutes(bn.totalBusinessMinutes)));
      tr.appendChild(makeCell(formatMinutes(bn.avgBusinessMinutes)));
      els.bottlenecksBody.appendChild(tr);
    });
  }

  async function loadIssuePulse() {
    if (!state.selectedIssueKey) return;
    const pulse = await invokeResolver('getIssuePulse', { issueKey: state.selectedIssueKey });
    const ev = pulse.evaluation;

    if (ev) {
      els.issueSlaBadge.textContent = ev.state;
      els.issueSlaBadge.className = 'sla-pill ' + slaClass(ev.state);
      els.issueSlaPercent.textContent = ev.percentConsumed.toFixed(1) + '%';
      els.issueSlaBar.style.width = Math.min(100, Math.max(0, ev.percentConsumed)) + '%';
      els.issueSlaBar.className =
        'progress-fill' +
        (ev.isBreached ? ' danger' : ev.isAtRisk ? ' warn' : ev.isCompleted ? ' success' : '');
      els.issueElapsedMin.textContent = formatMinutes(ev.elapsedBusinessMinutes);
      els.issueTargetMin.textContent = formatMinutes(ev.targetBusinessMinutes);
      els.issuePausedMin.textContent = formatMinutes(ev.pausedBusinessMinutes);
      els.issueCurrentStatus.textContent = ev.currentStatus;

      clearNode(els.issueStatusBreakdown);
      ev.timeInStatus.forEach(function (seg) {
        const row = document.createElement('div');
        row.className = 'status-row';
        const left = document.createElement('strong');
        left.textContent = seg.status + (seg.isPausedStatus ? ' (Paused)' : seg.isStopStatus ? ' (Done)' : '');
        const right = document.createElement('span');
        right.className = 'muted';
        right.textContent =
          formatMinutes(seg.businessMinutes) +
          ' business · ' +
          formatMinutes(seg.calendarMinutes) +
          ' calendar (' +
          seg.entries +
          'x)';
        row.appendChild(left);
        row.appendChild(right);
        els.issueStatusBreakdown.appendChild(row);
      });
    }

    if (pulse.activeTimer) {
      els.btnToggleTimer.textContent = 'Stop Timer & Log';
      els.timerStatusText.textContent =
        'Running since ' + pulse.activeTimer.startedAt + ' (' + (pulse.activeTimer.billable ? 'Billable' : 'Non-Billable') + ')';
    } else {
      els.btnToggleTimer.textContent = 'Start Timer';
      els.timerStatusText.textContent = 'No active timer on ' + pulse.issueKey + '.';
    }

    clearNode(els.issueWorklogsBody);
    pulse.worklogs.forEach(function (wl) {
      const tr = document.createElement('tr');
      tr.appendChild(makeCell(wl.startedAt.slice(0, 10)));
      tr.appendChild(makeCell(wl.userDisplayName));
      tr.appendChild(makeCell(formatMinutes(wl.durationMinutes)));
      tr.appendChild(makeCell(wl.billable ? 'Billable' : 'Non-Billable'));
      tr.appendChild(makeCell(formatMoney(wl.amountCents, wl.currency)));
      els.issueWorklogsBody.appendChild(tr);
    });
  }

  async function loadTimesheets() {
    const mine = await invokeResolver('getTimesheet', { periodType: 'WEEKLY' });
    state.currentTimesheetId = mine.timesheet.id;

    clearNode(els.myTimesheetSummary);
    const items = [
      { label: 'Period', value: mine.timesheet.periodStart + ' .. ' + mine.timesheet.periodEnd },
      { label: 'Status', value: mine.timesheet.status + (mine.timesheet.locked ? ' (Locked)' : '') },
      { label: 'Billable / Total', value: formatMinutes(mine.timesheet.billableMinutes) + ' / ' + formatMinutes(mine.timesheet.totalMinutes) },
      { label: 'Billable Value', value: formatMoney(mine.timesheet.totalAmountCents, mine.timesheet.currency) }
    ];
    items.forEach(function (it) {
      const box = document.createElement('div');
      box.className = 'kpi-box';
      const lbl = document.createElement('div');
      lbl.className = 'kpi-label';
      lbl.textContent = it.label;
      const val = document.createElement('div');
      val.className = 'kpi-val';
      val.textContent = it.value;
      box.appendChild(lbl);
      box.appendChild(val);
      els.myTimesheetSummary.appendChild(box);
    });

    clearNode(els.timesheetEntriesBody);
    mine.entries.forEach(function (entry) {
      const tr = document.createElement('tr');
      tr.appendChild(makeCell(entry.startedAt.slice(0, 10)));
      tr.appendChild(makeCell(entry.projectKey));
      tr.appendChild(makeCell(entry.issueKey));
      tr.appendChild(makeCell(entry.billingRole));
      tr.appendChild(makeCell(entry.billable ? 'Billable' : 'Non-Billable'));
      tr.appendChild(makeCell((entry.durationMinutes / 60).toFixed(2) + 'h'));
      tr.appendChild(makeCell(formatMoney(entry.hourlyRateCents, entry.currency) + '/h'));
      tr.appendChild(makeCell(formatMoney(entry.amountCents, entry.currency)));
      tr.appendChild(makeCell(entry.description));
      els.timesheetEntriesBody.appendChild(tr);
    });

    const queue = await invokeResolver('listTimesheets', {});
    clearNode(els.approvalQueueBody);
    queue.forEach(function (ts) {
      const tr = document.createElement('tr');
      tr.appendChild(makeCell(ts.id));
      tr.appendChild(makeCell(ts.userDisplayName));
      tr.appendChild(makeCell(ts.periodStart + ' .. ' + ts.periodEnd));
      tr.appendChild(makeCell(ts.status));
      tr.appendChild(makeCell(formatMinutes(ts.billableMinutes) + ' / ' + formatMinutes(ts.totalMinutes)));
      tr.appendChild(makeCell(formatMoney(ts.totalAmountCents, ts.currency)));

      const actTd = document.createElement('td');
      if (ts.status === 'SUBMITTED') {
        const approveBtn = document.createElement('button');
        approveBtn.className = 'btn btn-primary btn-sm';
        approveBtn.textContent = 'Approve';
        approveBtn.addEventListener('click', function () {
          reviewTimesheetAction(ts.id, 'approve');
        });
        const rejectBtn = document.createElement('button');
        rejectBtn.className = 'btn btn-danger btn-sm';
        rejectBtn.textContent = 'Reject';
        rejectBtn.addEventListener('click', function () {
          reviewTimesheetAction(ts.id, 'reject');
        });
        actTd.appendChild(approveBtn);
        actTd.appendChild(document.createTextNode(' '));
        actTd.appendChild(rejectBtn);
      } else {
        actTd.textContent = ts.reviewerAccountId ? 'Reviewed by ' + ts.reviewerAccountId : '-';
      }
      tr.appendChild(actTd);
      els.approvalQueueBody.appendChild(tr);
    });
  }

  async function loadBillingReport() {
    const query = state.projectKey ? { projectKey: state.projectKey } : {};
    const report = await invokeResolver('getBillingReport', query);
    clearNode(els.billingProjectBody);
    report.byProject.forEach(function (group) {
      const tr = document.createElement('tr');
      tr.appendChild(makeCell(group.label));
      tr.appendChild(makeCell((group.billableMinutes / 60).toFixed(2) + 'h'));
      tr.appendChild(makeCell((group.nonBillableMinutes / 60).toFixed(2) + 'h'));
      tr.appendChild(makeCell(group.currency));
      tr.appendChild(makeCell(formatMoney(group.totalAmountCents, group.currency)));
      els.billingProjectBody.appendChild(tr);
    });
  }

  async function reviewTimesheetAction(timesheetId, decision) {
    try {
      const reason = decision === 'reject' ? 'Please attach Jira issue references for non-billable hours.' : undefined;
      await invokeResolver('reviewTimesheet', {
        timesheetId: timesheetId,
        decision: decision,
        reason: reason
      });
      showToast('Timesheet ' + decision + 'd successfully.', 'success');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function refreshAll() {
    try {
      await loadTeamSla();
      await loadIssuePulse();
      await loadTimesheets();
      await loadBillingReport();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Event bindings
  els.tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      switchView(tab.dataset.view);
    });
  });

  els.actorSelect.addEventListener('change', function () {
    state.actorAccountId = els.actorSelect.value;
    refreshAll();
  });

  els.issueSelect.addEventListener('change', function () {
    state.selectedIssueKey = els.issueSelect.value;
    loadIssuePulse();
  });

  els.btnToggleTimer.addEventListener('click', async function () {
    try {
      const res = await invokeResolver('toggleTimer', {
        issueKey: state.selectedIssueKey,
        billable: els.wlBillable.value === 'true',
        description: els.wlDescription.value
      });
      showToast(
        res.action === 'started'
          ? 'Timer started on ' + state.selectedIssueKey
          : 'Timer stopped and worklog recorded.',
        'success'
      );
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.logWorkForm.addEventListener('submit', async function (evt) {
    evt.preventDefault();
    try {
      await invokeResolver('logWork', {
        issueKey: state.selectedIssueKey,
        durationMinutes: Number(els.wlMinutes.value),
        billable: els.wlBillable.value === 'true',
        description: els.wlDescription.value
      });
      els.wlDescription.value = '';
      showToast('Worklog recorded.', 'success');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  els.btnSubmitTs.addEventListener('click', async function () {
    if (!state.currentTimesheetId) return;
    try {
      await invokeResolver('submitTimesheet', { timesheetId: state.currentTimesheetId });
      showToast('Timesheet submitted and locked for manager review.', 'success');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  async function triggerExport(resolverKey) {
    try {
      const file = await invokeResolver(resolverKey, { includeBom: true });
      downloadBlob(file.filename, file.content, file.mimeType);
      showToast('Exported ' + file.filename + ' (client-side, zero egress).', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  els.btnExportCsvTs.addEventListener('click', function () {
    triggerExport('exportBillingCsv');
  });
  els.btnExportBillingCsv.addEventListener('click', function () {
    triggerExport('exportBillingCsv');
  });
  els.btnExportBillingJson.addEventListener('click', function () {
    triggerExport('exportBillingJson');
  });
  els.btnExportSlaCsv.addEventListener('click', function () {
    triggerExport('exportSlaAuditCsv');
  });

  window.__PULSE_APP__ = {
    invokeResolver: invokeResolver,
    bootstrapRuntimeContext: bootstrapRuntimeContext,
    getState: function () {
      return Object.assign({}, state);
    }
  };

  bootstrapRuntimeContext().then(refreshAll);
})();
