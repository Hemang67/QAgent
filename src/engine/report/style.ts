// Colours and helpers shared by the run sheets and the Guide (same design as the OMS workbook)
import type { Workbook, Worksheet } from 'exceljs';
import { ENV_LABEL } from '../../shared/types';
import type { JobResult } from '../records';

export const C = {
  navy: '1F3A5F',
  accent: '2E86AB',
  white: 'FFFFFF',
  ink: '101828',
  muted: '667085',
  line: 'D0D5DD',
  surface: 'F2F4F7',
  band: 'F9FAFB',
  note: 'FFF8E6',
  passed: { fill: 'DCFAE6', font: '067647' },
  failed: { fill: 'FEE4E2', font: 'B42318' },
  skipped: { fill: 'FEF0C7', font: 'B54708' },
  unverified: { fill: 'EAECF0', font: '344054' },
  info: { fill: 'D1E9FF', font: '175CD3' },
};
export const FONT = 'Segoe UI';

export const argb = (hex: string) => `FF${hex}`;
export const solid = (hex: string): any => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argb(hex) } });
export const font = (o: { bold?: boolean; italic?: boolean; size?: number; color?: string; underline?: boolean } = {}): any => ({
  name: FONT,
  size: 10,
  ...o,
  color: { argb: argb(o.color || C.ink) },
});
export const thin: any = { style: 'thin', color: { argb: argb(C.line) } };

export const resultStyle = (r: string | undefined) => {
  const key = String(r || '').split(' ')[0] as 'passed' | 'failed' | 'skipped' | 'unverified';
  return C[key] && typeof C[key] === 'object' ? (C[key] as { fill: string; font: string }) : C.unverified;
};

export const colLetter = (n: number) => {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

const SHORT_TYPE: Record<string, string> = {
  smoke: 'Smoke', impact: 'Impact', regression: 'Regression', flows: 'Flows', crud: 'CRUD', a11y: 'A11y',
  perf: 'Perf', links: 'Links', responsive: 'Responsive', visual: 'Visual', security: 'Security', pentest: 'Pentest',
};

const text = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? v : String(v).slice(0, 32000));

export const sheetName = (job: JobResult, wb: Workbook) => {
  const d = new Date(job.startedAt);
  const p = (x: number) => String(x).padStart(2, '0');
  let name = `${ENV_LABEL[job.env]} ${SHORT_TYPE[job.type]} ${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`
    .replace(/[[\]:*?/\\]/g, '')
    .slice(0, 28);
  const taken = new Set(wb.worksheets.map((s) => s.name.toLowerCase()));
  const base = name;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base.slice(0, 26)} ${i}`;
  return name;
};

export const sectionTitle = (ws: Worksheet, row: number, title: string, lastCol: number) => {
  const c = ws.getCell(`A${row}`);
  c.value = title;
  c.font = font({ bold: true, size: 13, color: C.navy });
  for (let i = 1; i <= lastCol; i++) ws.getCell(row, i).border = { bottom: { style: 'medium', color: { argb: argb(C.accent) } } };
  ws.getRow(row).height = 22;
};

export interface Column {
  key: string;
  label: string;
  wrap?: boolean;
  center?: boolean;
}

/** Title row + Excel table (filter buttons), navy header, coloured Result column. */
export const writeSection = (ws: Worksheet, tableName: string, startRow: number, title: string, columns: Column[], rows: Record<string, unknown>[], resultKey: string | null) => {
  sectionTitle(ws, startRow, title, columns.length);
  const headerRow = startRow + 1;
  const body = rows.length ? rows : [Object.fromEntries(columns.map((c, i) => [c.key, i === 0 ? 'No rows' : '']))];
  ws.addTable({
    name: tableName,
    ref: `A${headerRow}`,
    headerRow: true,
    style: { theme: 'TableStyleLight1', showRowStripes: false },
    columns: columns.map((c) => ({ name: c.label, filterButton: true })),
    rows: body.map((r) => columns.map((c) => text(r[c.key]))),
  });

  const hr = ws.getRow(headerRow);
  hr.height = 24;
  columns.forEach((c, i) => {
    const cell = hr.getCell(i + 1);
    cell.fill = solid(C.navy);
    cell.font = font({ bold: true, color: C.white });
    cell.alignment = { vertical: 'middle', horizontal: c.center ? 'center' : 'left' };
  });

  body.forEach((r, idx) => {
    const row = ws.getRow(headerRow + 1 + idx);
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.font = font();
      cell.alignment = { vertical: 'top', wrapText: !!c.wrap, horizontal: c.center ? 'center' : 'left' };
      cell.border = { bottom: thin };
      // Every row gets a fill: Excel's dark mode paints unfilled cells black under dark text
      cell.fill = solid(idx % 2 === 1 ? C.band : C.white);
      if (c.key === resultKey && rows.length) {
        const st = resultStyle(String(r[c.key]));
        cell.fill = solid(st.fill);
        cell.font = font({ bold: true, color: st.font });
        cell.alignment = { vertical: 'top', horizontal: 'center' };
      }
    });
  });
  return headerRow + body.length + 3;
};
