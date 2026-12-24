import fs from 'fs';
import ExcelJS from 'exceljs';
import type { FindingRow, HistoryRow, SheetRow, SheetView } from '../shared/ipc';
import type { PageResult } from '../shared/types';

// The workbook is the record of every run; the Results screen reads it back.

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if ('text' in v) return String(v.text);
    if ('result' in v) return String(v.result ?? '');
    if ('richText' in v) return v.richText.map((r) => r.text).join('');
    if (v instanceof Date) return v.toISOString();
  }
  return String(v);
};
const num = (v: ExcelJS.CellValue) => Number(cellText(v)) || 0;

const load = async (file: string) => {
  if (!fs.existsSync(file)) return null;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb;
};

/** Run History rows, newest first. */
export const readHistory = async (file: string): Promise<HistoryRow[]> => {
  const wb = await load(file);
  const ws = wb?.getWorksheet('Run History');
  if (!ws) return [];
  const rows: HistoryRow[] = [];
  ws.eachRow((r, i) => {
    if (i <= 4) return;
    const link = r.getCell(10).value;
    const sheet = link && typeof link === 'object' && 'hyperlink' in link ? (/#'(.+)'!A1/.exec(String(link.hyperlink))?.[1].replace(/''/g, "'") ?? null) : null;
    const rate = r.getCell(9).value;
    rows.push({
      runTime: cellText(r.getCell(1).value),
      env: cellText(r.getCell(2).value),
      type: cellText(r.getCell(3).value),
      result: cellText(r.getCell(4).value),
      passed: num(r.getCell(5).value),
      failed: num(r.getCell(6).value),
      skipped: num(r.getCell(7).value),
      unverified: num(r.getCell(8).value),
      passRate: typeof rate === 'number' ? rate : null,
      sheet,
      runBy: cellText(r.getCell(11).value),
      device: cellText(r.getCell(12).value),
      appAccount: cellText(r.getCell(13).value),
    });
  });
  return rows.reverse();
};

const PAGE_RESULTS: PageResult[] = ['passed', 'failed', 'skipped', 'unverified'];
const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];
// The phase labels the pentest sheet writes in its findings-by-phase column A
const PHASE_LABELS = ['Recon', 'Vuln analysis', 'Exploitation', 'Post-exploitation'];

/**
 * One run sheet: title, subtitle, notes line, then whatever tables it carries.
 * The layout differs by test type, so parsing is driven by the table header rows:
 *  - the page table ("Page" | "Heading / tab" | …)
 *  - the security-scan findings table ("Severity" | "CVSS 3.1" | "Check" | "URL" | "Evidence" | "How to fix")
 *  - a legacy security-scan table from before the CVSS column ("Severity" | "Check" | "URL or file" | "Evidence" | "How to fix"),
 *    so a workbook written by a released version still shows its past findings after the app updates
 *  - the penetration-test findings-by-phase table ("Phase" | "Severity" | "CVSS 3.1" | "Check" | "URL" | "Evidence" | "Reproduction" | "How to fix" | "Retest")
 * Rows that are not valid body rows of the current table (titles, the executive-summary
 * and retest-summary tables, scope/recon lines) are ignored, so they never become findings.
 */
export const readSheet = async (file: string, name: string): Promise<SheetView | null> => {
  const wb = await load(file);
  const ws = wb?.getWorksheet(name);
  if (!ws) return null;
  const rows: SheetRow[] = [];
  const findings: FindingRow[] = [];
  let mode: 'none' | 'pages' | 'security' | 'security-legacy' | 'pentest' = 'none';
  ws.eachRow((r, i) => {
    if (i <= 2) return; // title and subtitle bands
    const c1 = cellText(r.getCell(1).value);
    const c2 = cellText(r.getCell(2).value);
    // A recognised table header row switches which table we are reading
    if (c1 === 'Page' && c2 === 'Heading / tab') return void (mode = 'pages');
    if (c1 === 'Severity' && c2 === 'CVSS 3.1') return void (mode = 'security');
    if (c1 === 'Severity' && c2 === 'Check') return void (mode = 'security-legacy');
    if (c1 === 'Phase' && c2 === 'Severity') return void (mode = 'pentest');
    if (mode === 'pages') {
      const result = cellText(r.getCell(4).value) as PageResult;
      if (!c1 || c1 === 'No rows' || !PAGE_RESULTS.includes(result)) return;
      rows.push({
        page: c1,
        what: c2,
        kind: cellText(r.getCell(3).value),
        result,
        reason: cellText(r.getCell(5).value),
        details: cellText(r.getCell(6).value),
        consoleErrors: num(r.getCell(7).value),
        failedApi: num(r.getCell(8).value),
        ms: num(r.getCell(9).value),
        file: cellText(r.getCell(10).value),
      });
    } else if (mode === 'security') {
      if (!SEVERITIES.includes(c1)) return;
      findings.push({ severity: c1, cvss: c2, check: cellText(r.getCell(3).value), url: cellText(r.getCell(4).value), evidence: cellText(r.getCell(5).value), fix: cellText(r.getCell(6).value) });
    } else if (mode === 'security-legacy') {
      // Pre-CVSS layout (v0.1.x): Severity | Check | URL or file | Evidence | How to fix — no CVSS column
      if (!SEVERITIES.includes(c1)) return;
      findings.push({ severity: c1, check: c2, url: cellText(r.getCell(3).value), evidence: cellText(r.getCell(4).value), fix: cellText(r.getCell(5).value) });
    } else if (mode === 'pentest') {
      // Only a real findings-by-phase row (phase in col A, severity in col B): the
      // executive-summary and retest-summary tables put other text in these cells.
      if (!PHASE_LABELS.includes(c1) || !SEVERITIES.includes(c2)) return;
      findings.push({ severity: c2, phase: c1, cvss: cellText(r.getCell(3).value), check: cellText(r.getCell(4).value), url: cellText(r.getCell(5).value), evidence: cellText(r.getCell(6).value), fix: cellText(r.getCell(8).value), retest: cellText(r.getCell(9).value) });
    }
  });
  return {
    name,
    title: cellText(ws.getCell('A1').value),
    subtitle: cellText(ws.getCell('A2').value),
    summary: cellText(ws.getCell('A6').value),
    rows,
    findings,
  };
};
