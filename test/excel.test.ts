import fs from 'fs';
import os from 'os';
import path from 'path';
import ExcelJS from 'exceljs';
import { afterAll, describe, expect, it } from 'vitest';
import type { JobResult, PageRecord } from '../src/engine/records';
import { writeWorkbook } from '../src/engine/report/excel';
import { readSheet } from '../src/main/results';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qagent-xlsx-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const rec = (route: string, result: PageRecord['result']): PageRecord => ({
  route, kind: 'page', url: `https://app.example.com${route}`, result, classification: result === 'failed' ? 'api-5xx' : 'ok',
  problems: result === 'failed' ? [{ type: 'api-5xx', severity: 'error', detail: 'GET /api/x → 500' }] : [], consoleErrors: 0, failedApi: result === 'failed' ? 1 : 0, durationMs: 100,
});

const job = (type: JobResult['type'], records: PageRecord[], status: JobResult['status']): JobResult => ({
  env: 'dev', type, baseUrl: 'https://app.example.com', startedAt: Date.UTC(2026, 9, 30, 10, 5), endedAt: Date.UTC(2026, 9, 30, 10, 7),
  status, records, notes: [], readOnly: true, appAccount: 'qa@example.com',
});

const meta = { projectName: 'Demo', runBy: 'Tester', device: 'PC-1' };

describe('results workbook', () => {
  const file = path.join(dir, 'qagent-results.xlsx');

  it('creates the workbook: Guide, Run History, then the run sheet with failures first', async () => {
    const sheets = await writeWorkbook(file, [job('regression', [rec('/a', 'passed'), rec('/b', 'failed'), rec('/c', 'unverified')], 'failed')], meta, () => {});
    expect(sheets).toHaveLength(1);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Guide', 'Run History', sheets[0]]);
    const ws = wb.getWorksheet(sheets[0])!;
    expect(ws.getCell('A10').value).toBe('/b'); // failures first
    expect(ws.getCell('A5').value).toBe(1); // passed tile
    expect((ws.getCell('I5').value as { formula: string }).formula).toContain('A5/(A5+C5+G5)');
    const history = wb.getWorksheet('Run History')!;
    expect(history.getCell('D5').value).toBe('failed');
    expect(history.getCell('I5').value).toBeCloseTo(1 / 3);
    expect(history.getCell('M5').value).toBe('qa@example.com');
  });

  it('appends later runs newest first, and gives gated types a history row without a sheet', async () => {
    const sheets = await writeWorkbook(file, [job('smoke', [rec('/a', 'failed')], 'failed'), job('regression', [], 'skipped')], meta, () => {});
    expect(sheets).toHaveLength(1);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    expect(wb.worksheets[2].name).toBe(sheets[0]);
    const history = wb.getWorksheet('Run History')!;
    expect(history.getCell('D7').value).toBe('skipped');
    expect(history.getCell('J7').value).toBe('—');
    // Same minute, same type: names stay unique
    expect(new Set(wb.worksheets.map((w) => w.name)).size).toBe(wb.worksheets.length);
  });

  it('writes a pentest sheet with scope, findings-by-phase and a retest column', async () => {
    const out = path.join(dir, 'pentest.xlsx');
    const open = { severity: 'High' as const, check: 'API missing authentication', url: 'https://app.example.com/api/orders', evidence: 'Returned data without a token', fix: 'Require a session', phase: 'exploitation' as const, reproduction: 'GET /api/orders without a token' };
    const unphased = { severity: 'Low' as const, check: 'Security headers', url: 'https://app.example.com/', evidence: 'No CSP', fix: 'Add one' };
    const gone = { severity: 'Medium' as const, check: 'GraphQL introspection', url: 'https://app.example.com/graphql', evidence: 'No longer present', fix: 'Disable it', phase: 'recon' as const };
    const pentest: JobResult = {
      ...job('pentest', [{ ...rec('Mass assignment', 'unverified'), kind: 'check' }], 'failed'),
      scope: ['Base URL https://app.example.com'],
      recon: { framework: 'react', pages: 4, apis: ['https://app.example.com/api/orders'], schemas: ['https://app.example.com/openapi.json'], boxLevel: 'grey' },
      findings: [unphased, open],
      retest: [{ finding: open, status: 'regressed' }, { finding: unphased, status: 'new' }, { finding: gone, status: 'fixed' }],
    };
    const sheets = await writeWorkbook(out, [pentest], meta, () => {});
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(out);
    const ws = wb.getWorksheet(sheets[0])!;
    expect(sheets[0]).toContain('Pentest');
    const grid: string[][] = [];
    ws.eachRow((row) => grid.push((row.values as unknown[]).slice(1).map((v) => String(v ?? ''))));
    const all = grid.flat().join('\n');
    for (const want of ['Scope', 'Base URL https://app.example.com', 'Executive summary', 'Recon inventory', 'openapi.json', 'Findings by phase', 'Retest', 'Retest summary', 'Exploitation']) expect(all).toContain(want);
    // Severity tiles count the current findings only; the fifth shows what was not checked
    expect(['A4', 'B4', 'C4', 'D4', 'E4'].map((a) => ws.getCell(a).value)).toEqual(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNVERIFIED']);
    expect(['A5', 'B5', 'C5', 'D5', 'E5'].map((a) => ws.getCell(a).value)).toEqual([0, 1, 0, 1, 1]);
    expect(all).toContain('Not checked: Mass assignment');
    // Phase order, the fixed finding included, an unphased one under analysis
    const rows = grid.filter((r) => r[2]?.includes('CVSS:3.1/'));
    expect(rows.map((r) => [r[0], r[3], r[8]])).toEqual([
      ['Recon', 'GraphQL introspection', 'fixed'],
      ['Vuln analysis', 'Security headers', 'new'],
      ['Exploitation', 'API missing authentication', 'regressed'],
    ]);
    expect(rows[2][2]).toBe('7.5 (High)\nCVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N');
    expect(rows[2][6]).toBe('GET /api/orders without a token');
    expect(wb.getWorksheet('Run History')!.getCell('C5').value).toBe('Penetration test');
  });

  it('refuses a results file that is not .xlsx', async () => {
    await expect(writeWorkbook(path.join(dir, 'r.csv'), [], meta, () => {})).rejects.toThrow(/\.xlsx/);
  });
});

describe('the in-app Results reader (readSheet)', () => {
  it('maps the security findings columns (check/url/evidence/fix) and captures CVSS', async () => {
    const out = path.join(dir, 'sec-read.xlsx');
    const secJob: JobResult = {
      ...job('security', [rec('/a', 'passed'), rec('/b', 'failed')], 'failed'),
      findings: [
        { severity: 'High', check: 'Secrets in code', url: 'src/a.js:1', evidence: 'A token is hard-coded in the bundle', fix: 'Rotate it and move it server-side' },
        { severity: 'Low', check: 'Security headers', url: 'https://app.example.com/', evidence: 'Content-Security-Policy is missing', fix: 'Send a CSP header' },
      ],
    };
    const sheets = await writeWorkbook(out, [secJob], meta, () => {});
    const view = (await readSheet(out, sheets[0]))!;
    expect(view).not.toBeNull();
    expect(view.rows.map((r) => r.page).sort()).toEqual(['/a', '/b']);
    const secret = view.findings.find((f) => f.check === 'Secrets in code')!;
    expect(secret).toMatchObject({ severity: 'High', check: 'Secrets in code', url: 'src/a.js:1', evidence: 'A token is hard-coded in the bundle', fix: 'Rotate it and move it server-side' });
    expect(secret.cvss).toMatch(/CVSS:3\.1\//);
    expect(view.findings).toHaveLength(2);
    expect(view.findings.every((f) => ['Critical', 'High', 'Medium', 'Low'].includes(f.severity))).toBe(true);
  });

  it('still reads a legacy security sheet written before the CVSS column (Severity | Check | …)', async () => {
    // A released version (v0.1.x, no CVSS column b27d505) wrote this layout. After an update,
    // the reader must still surface those past findings, not silently drop them.
    const out = path.join(dir, 'sec-legacy.xlsx');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Security — dev');
    ws.getCell('A1').value = 'Security — dev';
    ws.getCell('A2').value = 'Read-only scan';
    const cells = (row: number, vals: string[]) => vals.forEach((v, i) => (ws.getRow(row).getCell(i + 1).value = v));
    cells(8, ['Severity', 'Check', 'URL or file', 'Evidence', 'How to fix']);
    cells(9, ['High', 'Secrets in code', 'src/a.js:1', 'A token is hard-coded', 'Rotate it']);
    cells(10, ['Low', 'Security headers', 'https://app.example.com/', 'CSP is missing', 'Send a CSP']);
    await wb.xlsx.writeFile(out);
    const view = (await readSheet(out, 'Security — dev'))!;
    expect(view.findings).toHaveLength(2);
    const secret = view.findings.find((f) => f.check === 'Secrets in code')!;
    expect(secret).toMatchObject({ severity: 'High', check: 'Secrets in code', url: 'src/a.js:1', evidence: 'A token is hard-coded', fix: 'Rotate it' });
    expect(view.findings.every((f) => ['Critical', 'High', 'Medium', 'Low'].includes(f.severity))).toBe(true);
  });

  it('parses the pentest findings-by-phase sheet and never renders summary/scope rows as findings', async () => {
    const out = path.join(dir, 'pentest-read.xlsx');
    const open = { severity: 'High' as const, check: 'API missing authentication', url: 'https://app.example.com/api/orders', evidence: 'Returned data without a token', fix: 'Require a session', phase: 'exploitation' as const, reproduction: 'GET /api/orders without a token' };
    const unphased = { severity: 'Low' as const, check: 'Security headers', url: 'https://app.example.com/', evidence: 'No CSP', fix: 'Add one' };
    const gone = { severity: 'Medium' as const, check: 'GraphQL introspection', url: 'https://app.example.com/graphql', evidence: 'No longer present', fix: 'Disable it', phase: 'recon' as const };
    const pentest: JobResult = {
      ...job('pentest', [{ ...rec('Mass assignment', 'unverified'), kind: 'check' }], 'failed'),
      scope: ['Base URL https://app.example.com'],
      recon: { framework: 'react', pages: 4, apis: ['https://app.example.com/api/orders'], schemas: ['https://app.example.com/openapi.json'], boxLevel: 'grey' },
      findings: [unphased, open],
      retest: [{ finding: open, status: 'regressed' }, { finding: unphased, status: 'new' }, { finding: gone, status: 'fixed' }],
    };
    const sheets = await writeWorkbook(out, [pentest], meta, () => {});
    const view = (await readSheet(out, sheets[0]))!;
    // Exactly the three findings-by-phase rows; no scope line or executive-summary count row
    expect(view.findings.map((f) => f.check).sort()).toEqual(['API missing authentication', 'GraphQL introspection', 'Security headers']);
    expect(view.findings.every((f) => ['Critical', 'High', 'Medium', 'Low'].includes(f.severity))).toBe(true);
    const api = view.findings.find((f) => f.check === 'API missing authentication')!;
    expect(api).toMatchObject({ severity: 'High', url: 'https://app.example.com/api/orders', evidence: 'Returned data without a token', fix: 'Require a session', phase: 'Exploitation', retest: 'regressed' });
    expect(api.cvss).toMatch(/CVSS:3\.1\//);
    // A pentest sheet has no page table
    expect(view.rows).toHaveLength(0);
  });
});
