import type { PageRecord } from '../records';
import type { Finding } from './client';

const RANK = { Critical: 0, High: 1, Medium: 2, Low: 3 };

/** A result row for a check: passing and empty by default; override what the check found. */
export const row = (check: string, o: Partial<PageRecord>): PageRecord => ({ route: check, kind: 'check', url: null, result: 'passed', classification: 'ok', problems: [], consoleErrors: 0, failedApi: 0, durationMs: 0, ...o });

/** A check that could not be run or trusted: reported unverified, never passed. */
export const unverified = (check: string, type: string, detail: string) => row(check, { result: 'unverified', classification: type, problems: [{ type, severity: 'info', detail }] });

/** Turns a check's findings into one result row: fails on anything above Low. */
export const summarise = (check: string, found: Finding[], ms: number): PageRecord => {
  const worst = [...found].sort((a, b) => RANK[a.severity] - RANK[b.severity])[0];
  const failed = found.some((f) => f.severity !== 'Low');
  return row(check, {
    tabPath: found.length ? `${found.length} finding(s)` : 'Nothing found',
    result: failed ? 'failed' : 'passed',
    classification: worst ? worst.severity.toLowerCase() : 'ok',
    problems: found.map((f) => ({ type: f.severity.toLowerCase(), severity: f.severity === 'Low' ? 'warning' : 'error', detail: `${f.url}: ${f.evidence}` })),
    durationMs: ms,
  });
};
