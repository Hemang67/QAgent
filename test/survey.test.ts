import { describe, expect, it, vi } from 'vitest';

// The survey opens real browser pages; stub the page monitor and readiness wait
// so this test can drive `survey` with plain fake pages. Isolated in its own
// file so these module mocks never leak into the wider security suite.
vi.mock('../src/engine/monitor', () => ({
  PageMonitor: class {
    async attach() {}
    isApi(q: any) {
      // URL-based so the API-collection test below can emit API requests; the
      // page-order tests use non-/api/ paths and emit no requests, so they see none.
      return /\/api\//.test(q?.url?.() ?? '');
    }
  },
}));
vi.mock('../src/engine/readiness', () => ({
  waitForReady: async () => ({}),
}));

import { checkHeaders, survey } from '../src/engine/security/passive';
import { findingKey } from '../src/engine/pentest/ledger';

const BASE = 'https://app.example.com';

/**
 * A browser context whose pages finish `goto` after a per-path delay, so the
 * completion order of the 3-at-a-time survey batch can be set from the test.
 * Every page returns no security headers, so each is "missing" them.
 */
const contextWith = (delayByPath: Record<string, number>) =>
  ({
    newPage: async () => {
      let current = '';
      return {
        on: () => {},
        goto: async (url: string) => {
          current = url;
          await new Promise((r) => setTimeout(r, delayByPath[new URL(url).pathname] ?? 0));
          return { status: () => 200, headers: () => ({}) };
        },
        url: () => current,
        locator: () => ({}),
        evaluate: async () => ({ scripts: [], resources: [], text: '', links: [], storage: [] }),
        close: async () => {},
      };
    },
  }) as any;

/**
 * Like contextWith, but each page emits its own API GET request(s) after load, so the
 * completion order of the batch decides the order requests arrive — the condition that
 * used to make survey().apis (and thus the CORS finding key) nondeterministic.
 */
const contextWithApis = (delayByPath: Record<string, number>, apiByPath: Record<string, string[]>) =>
  ({
    newPage: async () => {
      let current = '';
      let onRequest: ((q: any) => void) | null = null;
      return {
        on: (evt: string, h: (q: any) => void) => {
          if (evt === 'request') onRequest = h;
        },
        goto: async (url: string) => {
          current = url;
          const path = new URL(url).pathname;
          await new Promise((res) => setTimeout(res, delayByPath[path] ?? 0));
          for (const api of apiByPath[path] ?? []) onRequest?.({ method: () => 'GET', url: () => api, headers: () => ({}) });
          return { status: () => 200, headers: () => ({}) };
        },
        url: () => current,
        locator: () => ({}),
        evaluate: async () => ({ scripts: [], resources: [], text: '', links: [], storage: [] }),
        close: async () => {},
      };
    },
  }) as any;

const pages = ['/a', '/b', '/c'].map((route) => ({ route, url: BASE + route }));
const r = { readyTimeoutMs: 1000 } as any;

const runSurvey = (delayByPath: Record<string, number>) => survey(contextWith(delayByPath), pages as any, {} as any, r, '/login');

describe('survey determinism', () => {
  it('returns pages in input order whatever order the goto calls finish in', async () => {
    const forward = await runSurvey({ '/a': 0, '/b': 20, '/c': 40 });
    const reverse = await runSurvey({ '/a': 40, '/b': 20, '/c': 0 });
    expect(forward.pages.map((p) => p.url)).toEqual([`${BASE}/a`, `${BASE}/b`, `${BASE}/c`]);
    expect(reverse.pages.map((p) => p.url)).toEqual([`${BASE}/a`, `${BASE}/b`, `${BASE}/c`]);
  });

  it('keeps the aggregated "Security headers" finding key stable across runs', async () => {
    const keys = (s: Awaited<ReturnType<typeof survey>>) =>
      checkHeaders(s, BASE)
        .filter((f) => f.check === 'Security headers')
        .map(findingKey);
    const forward = keys(await runSurvey({ '/a': 0, '/b': 20, '/c': 40 }));
    const reverse = keys(await runSurvey({ '/a': 40, '/b': 20, '/c': 0 }));
    expect(forward.length).toBeGreaterThan(0);
    expect(reverse).toEqual(forward);
  });

  it('collects API calls in page (input) order whatever order the pages finish in', async () => {
    const apiByPath = { '/a': [`${BASE}/api/a`], '/b': [`${BASE}/api/b`], '/c': [`${BASE}/api/c`] };
    const run = (delayByPath: Record<string, number>) => survey(contextWithApis(delayByPath, apiByPath), pages as any, {} as any, r, '/login');
    const forward = await run({ '/a': 0, '/b': 20, '/c': 40 });
    const reverse = await run({ '/a': 40, '/b': 20, '/c': 0 });
    expect([...forward.apis.keys()]).toEqual([`${BASE}/api/a`, `${BASE}/api/b`, `${BASE}/api/c`]);
    expect([...reverse.apis.keys()]).toEqual([...forward.apis.keys()]);
  });
});
