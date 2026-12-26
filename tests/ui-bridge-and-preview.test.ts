import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { resolveSafeStaticPath } from '../src/preview-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const APP_JS_PATH = path.join(PROJECT_ROOT, 'static', 'ui', 'app.js');

interface MockElement {
  id: string;
  tagName: string;
  textContent: string;
  value: string;
  className: string;
  dataset: Record<string, string>;
  style: Record<string, string>;
  children: MockElement[];
  firstChild: MockElement | null;
  classList: {
    add: (cls: string) => void;
    remove: (cls: string) => void;
    toggle: (cls: string, force?: boolean) => boolean;
    contains: (cls: string) => boolean;
  };
  setAttribute: (k: string, v: string) => void;
  appendChild: (child: MockElement) => MockElement;
  removeChild: (child: MockElement) => MockElement;
  addEventListener: (event: string, cb: (...args: unknown[]) => void) => void;
}

function createMockElement(id: string, initialClasses: string[] = []): MockElement {
  const classes = new Set<string>(initialClasses);
  const el: MockElement = {
    id,
    tagName: 'DIV',
    textContent: '',
    value: '',
    className: initialClasses.join(' '),
    dataset: {},
    style: {},
    children: [],
    get firstChild() {
      return el.children[0] ?? null;
    },
    classList: {
      add(cls: string) {
        classes.add(cls);
        el.className = Array.from(classes).join(' ');
      },
      remove(cls: string) {
        classes.delete(cls);
        el.className = Array.from(classes).join(' ');
      },
      toggle(cls: string, force?: boolean) {
        const shouldAdd = force !== undefined ? force : !classes.has(cls);
        if (shouldAdd) classes.add(cls);
        else classes.delete(cls);
        el.className = Array.from(classes).join(' ');
        return shouldAdd;
      },
      contains(cls: string) {
        return classes.has(cls);
      }
    },
    setAttribute() {
      // no-op
    },
    appendChild(child: MockElement) {
      el.children.push(child);
      return child;
    },
    removeChild(child: MockElement) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
      return child;
    },
    addEventListener() {
      // no-op
    }
  };
  return el;
}

function bootAppInSandbox(options: {
  nativeBridge?: { callBridge: (name: string, payload?: unknown) => Promise<unknown> };
  customBridge?: { invoke: (fn: string, payload?: unknown) => Promise<unknown> };
  fetchImpl?: ReturnType<typeof vi.fn>;
  protocol?: string;
}) {
  const elementsById = new Map<string, MockElement>();
  const getOrCreate = (id: string): MockElement => {
    let el = elementsById.get(id);
    if (!el) {
      el = createMockElement(id);
      elementsById.set(id, el);
    }
    return el;
  };

  const roleSwitcher = createMockElement('role-switcher', ['role-switcher']);
  const tabs = ['issue', 'timesheet', 'sla'].map((v) => {
    const tab = createMockElement(`tab-${v}`, v === 'issue' ? ['tab', 'active'] : ['tab']);
    tab.dataset['view'] = v;
    return tab;
  });

  const documentMock = {
    getElementById: (id: string) => getOrCreate(id),
    querySelector: (sel: string) => (sel === '.role-switcher' ? roleSwitcher : null),
    querySelectorAll: (sel: string) => (sel === '.tab' ? tabs : []),
    createElement: (tag: string) => {
      const el = createMockElement('');
      el.tagName = tag.toUpperCase();
      return el;
    },
    createTextNode: (text: string) => {
      const el = createMockElement('');
      el.textContent = text;
      return el;
    },
    body: createMockElement('body')
  };

  const fetchMock =
    options.fetchImpl ??
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ result: {} })
    }));

  const windowObj: Record<string, unknown> = {
    location: { protocol: options.protocol ?? 'https:' },
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    __bridge: options.nativeBridge,
    __FORGE_BRIDGE__: options.customBridge
  };

  const context = vm.createContext({
    window: windowObj,
    document: documentMock,
    fetch: fetchMock,
    URL: {
      createObjectURL: () => 'blob:mock',
      revokeObjectURL: () => undefined
    },
    Blob: class MockBlob {},
    console
  });

  const code = readFileSync(APP_JS_PATH, 'utf8');
  vm.runInContext(code, context, { filename: 'static/ui/app.js' });

  const pulseApp = windowObj['__PULSE_APP__'] as {
    invokeResolver: (fn: string, payload?: unknown) => Promise<unknown>;
    bootstrapRuntimeContext: () => Promise<void>;
    getState: () => {
      activeView: string;
      actorAccountId: string;
      selectedIssueKey: string;
      projectKey?: string;
      forgeRuntime: boolean;
    };
  };

  return { pulseApp, roleSwitcher, fetchMock, tabs, elementsById };
}

function makeBridgeMockResponses() {
  return {
    getTeamSlaSummary: {
      totalIssues: 1,
      counts: { NOT_STARTED: 0, ON_TRACK: 1, PAUSED: 0, AT_RISK: 0, BREACHED: 0, MET: 0 },
      breachRatePercent: 0,
      averageElapsedBusinessMinutes: 45,
      bottlenecks: [],
      evaluations: [
        {
          issueKey: 'JIRA-777',
          summary: 'Forge Bridge Test Issue',
          issueType: 'Story',
          currentStatus: 'In Progress',
          state: 'ON_TRACK',
          elapsedBusinessMinutes: 45,
          targetBusinessMinutes: 480,
          pausedBusinessMinutes: 0,
          percentConsumed: 9.38,
          isBreached: false,
          isAtRisk: false,
          isCompleted: false,
          timeInStatus: []
        }
      ]
    },
    getIssuePulse: {
      issueKey: 'JIRA-777',
      evaluation: {
        issueKey: 'JIRA-777',
        currentStatus: 'In Progress',
        state: 'ON_TRACK',
        elapsedBusinessMinutes: 45,
        targetBusinessMinutes: 480,
        pausedBusinessMinutes: 0,
        percentConsumed: 9.38,
        isBreached: false,
        isAtRisk: false,
        isCompleted: false,
        timeInStatus: []
      },
      activeTimer: null,
      worklogs: []
    },
    getTimesheet: {
      timesheet: {
        id: 'ts-1',
        periodStart: '2026-05-04',
        periodEnd: '2026-05-10',
        status: 'DRAFT',
        locked: false,
        billableMinutes: 60,
        totalMinutes: 60,
        totalAmountCents: 15000,
        currency: 'USD'
      },
      entries: []
    },
    listTimesheets: [],
    getBillingReport: {
      byProject: []
    }
  };
}

describe('Forge Custom UI Bridge Regression (`static/ui/app.js`)', () => {
  it('invokes window.__bridge.callBridge("invoke", ...) in real Jira Cloud Forge, hides role-switcher, reads getContext, and never calls fetch', async () => {
    const responses = makeBridgeMockResponses();
    const callBridge = vi.fn(async (bridgeMethod: string, arg?: unknown) => {
      if (bridgeMethod === 'getContext') {
        return {
          accountId: 'jira-real-user-42',
          extension: {
            type: 'jira:projectPage',
            issue: { key: 'JIRA-777' },
            project: { key: 'JIRA' }
          }
        };
      }
      if (bridgeMethod === 'invoke') {
        const req = arg as { functionKey: keyof typeof responses; payload: unknown };
        return responses[req.functionKey];
      }
      throw new Error(`Unexpected bridge call: ${bridgeMethod}`);
    });

    const fetchMock = vi.fn();
    const { pulseApp, roleSwitcher } = bootAppInSandbox({
      nativeBridge: { callBridge },
      fetchImpl: fetchMock
    });

    // Wait for initial bootstrapRuntimeContext().then(refreshAll) microtasks
    await new Promise((r) => setTimeout(r, 20));

    // Role switcher MUST be hidden when running inside real Jira Cloud Forge
    expect(roleSwitcher.classList.contains('hidden')).toBe(true);
    // Zero fallback fetch() calls when Forge bridge is present
    expect(fetchMock).not.toHaveBeenCalled();

    // Verify getContext populated issueKey, projectKey, accountId, and activeView
    const st = pulseApp.getState();
    expect(st.forgeRuntime).toBe(true);
    expect(st.actorAccountId).toBe('jira-real-user-42');
    expect(st.selectedIssueKey).toBe('JIRA-777');
    expect(st.projectKey).toBe('JIRA');
    expect(st.activeView).toBe('timesheet');

    // Verify callBridge was called with exact Forge Custom UI invoke contract
    expect(callBridge).toHaveBeenCalledWith('getContext');
    expect(callBridge).toHaveBeenCalledWith('invoke', {
      functionKey: 'getIssuePulse',
      payload: { issueKey: 'JIRA-777' }
    });
    expect(callBridge).toHaveBeenCalledWith('invoke', {
      functionKey: 'getTeamSlaSummary',
      payload: { projectKey: 'JIRA' }
    });

    // Direct invokeResolver call also routes through window.__bridge.callBridge('invoke', ...)
    const directRes = await pulseApp.invokeResolver('getIssuePulse', {
      issueKey: 'JIRA-777'
    });
    expect((directRes as { issueKey: string }).issueKey).toBe('JIRA-777');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('supports optional window.__FORGE_BRIDGE__.invoke shim without falling back to fetch', async () => {
    const responses = makeBridgeMockResponses();
    const invokeShim = vi.fn(async (fn: string) => responses[fn as keyof typeof responses]);
    const fetchMock = vi.fn();

    const { pulseApp } = bootAppInSandbox({
      customBridge: { invoke: invokeShim },
      fetchImpl: fetchMock
    });

    await new Promise((r) => setTimeout(r, 20));
    await pulseApp.invokeResolver('getBillingReport', { projectKey: 'ACME' });

    expect(invokeShim).toHaveBeenCalledWith('getBillingReport', { projectKey: 'ACME' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to same-origin ./api/invoke and keeps role-switcher visible in local preview mode', async () => {
    const responses = makeBridgeMockResponses();
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      const parsed = JSON.parse(init.body) as { functionKey: keyof typeof responses };
      return {
        ok: true,
        json: async () => ({ result: responses[parsed.functionKey] ?? {} })
      };
    });

    const { roleSwitcher, pulseApp } = bootAppInSandbox({
      fetchImpl: fetchMock,
      protocol: 'http:'
    });

    await new Promise((r) => setTimeout(r, 20));

    expect(pulseApp.getState().forgeRuntime).toBe(false);
    expect(roleSwitcher.classList.contains('hidden')).toBe(false);
    expect(fetchMock).toHaveBeenCalled();
    expect(fetchMock.mock.calls[0]?.[0]).toBe('./api/invoke');
  });
});

describe('Preview Server Static Path Safety (`resolveSafeStaticPath`)', () => {
  it('blocks sibling-prefix path traversal, parent traversal, directory reads, and malformed encodings', () => {
    const tmpBase = mkdtempSync(path.join(os.tmpdir(), 'pulse-preview-test-'));
    try {
      const uiRoot = path.join(tmpBase, 'ui');
      const siblingSecret = path.join(tmpBase, 'ui-secret');
      const subDir = path.join(uiRoot, 'assets');

      mkdirSync(uiRoot, { recursive: true });
      mkdirSync(siblingSecret, { recursive: true });
      mkdirSync(subDir, { recursive: true });

      writeFileSync(path.join(uiRoot, 'index.html'), '<h1>ok</h1>');
      writeFileSync(path.join(uiRoot, 'styles.css'), 'body{}');
      writeFileSync(path.join(siblingSecret, 'leak.txt'), 'TOP_SECRET');
      writeFileSync(path.join(tmpBase, 'outside.txt'), 'OUTSIDE');

      // Legitimate files succeed
      expect(resolveSafeStaticPath(uiRoot, '/')).toBe(path.join(uiRoot, 'index.html'));
      expect(resolveSafeStaticPath(uiRoot, '/styles.css')).toBe(
        path.join(uiRoot, 'styles.css')
      );

      // Sibling prefix bypass (`.../ui-secret/leak.txt` startsWith `.../ui` naively!) MUST be blocked
      expect(resolveSafeStaticPath(uiRoot, '/../ui-secret/leak.txt')).toBeNull();
      expect(resolveSafeStaticPath(uiRoot, '/%2e%2e/ui-secret/leak.txt')).toBeNull();

      // Parent directory traversal MUST be blocked
      expect(resolveSafeStaticPath(uiRoot, '/../outside.txt')).toBeNull();

      // Directory read MUST return null (404) instead of throwing EISDIR (500)
      expect(resolveSafeStaticPath(uiRoot, '/assets')).toBeNull();
      expect(resolveSafeStaticPath(uiRoot, '/assets/')).toBeNull();
      expect(resolveSafeStaticPath(uiRoot, '/.')).toBeNull();

      // Malformed percent encoding & null byte injection MUST return null
      expect(resolveSafeStaticPath(uiRoot, '/%E0%A4%A')).toBeNull();
      expect(resolveSafeStaticPath(uiRoot, '/index.html%00.png')).toBeNull();
    } finally {
      rmSync(tmpBase, { recursive: true, force: true });
    }
  });
});
