import { decimalsFor } from '@/utils/financial';
import { cssFamilyFor, fallbackFontKeyFor, fontFaceCssFor } from '../rendering/branding/font-catalog';
import { RenderLanguage } from '../rendering/language/supported-languages';
import { escapeHtml } from '../rendering/render-html';
import { expenseReportStrings } from './expense-report-strings';

interface ReportAmount {
  amount: number;
  currency: string;
}

export interface ExpenseReportRow extends ReportAmount {
  number: number;
  date: string;
  category: string;
  description: string;
  departure?: string | null;
  arrival?: string | null;
  route?: string | null;
  tripType?: 'one-way' | 'round-trip' | null;
  notes?: string | null;
  hasReceipt: boolean;
}

export interface ExpenseReportData {
  company: string;
  claimant: string;
  dateFrom: string;
  dateTo: string;
  generatedOn: string;
  generatedOnIsUtc: boolean;
  rows: ExpenseReportRow[];
  totals: ReportAmount[];
}

const REPORT_CSS = `
  body { padding-inline: 1mm; }
  header { border-bottom: 2px solid #263447; margin-bottom: 18px; padding-bottom: 12px; }
  h1 { font-size: 24px; margin: 0 0 6px; }
  .company { font-size: 15px; margin: 0 0 10px; }
  .summary { display: grid; grid-template-columns: 1fr 1.3fr auto; gap: 12px; margin: 0; }
  dt { color: #475569; }
  dd { margin: 2px 0 0; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 9pt; }
  thead { display: table-header-group; background: #e9eef4; }
  tbody, tr { break-inside: avoid; }
  th, td { padding: 6px 5px; border: 1px solid #cbd5e1; vertical-align: top; }
  th { text-align: left; }
  .station { display: inline-block; max-width: 100%; }
  .amount { text-align: right; }
  .receipt { text-align: center; }
  .notes { color: #475569; white-space: pre-wrap; }
  .totals { display: grid; justify-content: end; text-align: right; margin: 12px 0 20px; break-inside: avoid; }
  .totals dt { font-weight: bold; color: inherit; }
  section { break-inside: avoid; }
  h2 { font-size: 13pt; margin: 0 0 8px; }
  .signatures { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .signature { border: 1px solid #cbd5e1; padding: 8px; }
  .signature dl { display: grid; grid-template-columns: auto 1fr; align-items: end; gap: 8px; margin: 6px 0 0; }
  .signature dd { border-bottom: 1px solid #94a3b8; min-height: 20px; }
`;

function htmlDocument(language: RenderLanguage, content: string, css = ''): string {
  const fallback = fallbackFontKeyFor(language, content);
  const fonts = fallback ? `Arial, "${cssFamilyFor(fallback)}", sans-serif` : 'Arial, sans-serif';
  return `<!doctype html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <style>
    ${fontFaceCssFor(fallback)}
    body { margin: 0; color: #182433; font: 10pt/1.4 ${fonts}; overflow-wrap: anywhere; }
    ${css}
  </style>
</head>
<body>${content}</body>
</html>`;
}

function amountText(value: ReportAmount, language: RenderLanguage) {
  const digits = decimalsFor(value.currency);
  const number = new Intl.NumberFormat(language, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value.amount);
  return escapeHtml(`${number} ${value.currency}`);
}

export function renderExpenseReportHtml(report: ExpenseReportData, language: RenderLanguage): string {
  const labels = expenseReportStrings[language];
  const columns = [
    [labels.date, 11],
    [labels.category, 11],
    [labels.description, 20],
    [labels.segment, 14],
    [labels.route, 13],
    [labels.tripType, 10],
    [labels.amount, 12],
    [labels.receipt, 9],
  ] as const;
  const columnWidths = columns.map(([, width]) => `<col style="width:${width}%">`).join('');
  const headers = columns.map(([heading]) => `<th scope="col">${escapeHtml(heading)}</th>`).join('');

  const rows = report.rows
    .map((row) => {
      const segment = [row.departure, row.arrival]
        .flatMap((station) => (station ? [`<span class="station">${escapeHtml(station)}</span>`] : []))
        .join(' → ');
      const trip = row.tripType ? labels.trips[row.tripType] : '';
      const notes = row.notes
        ? `<tr><td class="notes" colspan="8">${escapeHtml(labels.notes)} ${escapeHtml(row.notes)}</td></tr>`
        : '';
      return `<tbody>
      <tr>
        <td>${escapeHtml(row.date)}</td>
        <td>${escapeHtml(row.category)}</td>
        <td>${escapeHtml(row.description)}</td>
        <td>${segment}</td>
        <td>${escapeHtml(row.route ?? '')}</td>
        <td>${escapeHtml(trip)}</td>
        <td class="amount">${amountText(row, language)}</td>
        <td class="receipt">${row.hasReceipt ? row.number : ''}</td>
      </tr>
      ${notes}
    </tbody>`;
    })
    .join('');
  const totals = report.totals.map((total) => `<dd>${amountText(total, language)}</dd>`).join('');
  const signatures = [labels.claimant, labels.approver]
    .map(
      (role) => `<div class="signature">
    <strong>${escapeHtml(role)}</strong>
    <dl>
      <dt>${escapeHtml(labels.date)}</dt><dd></dd>
      <dt>${escapeHtml(labels.signature)}</dt><dd></dd>
    </dl>
  </div>`,
    )
    .join('');
  const content = `<header>
    <h1>${escapeHtml(labels.title)}</h1>
    <p class="company">${escapeHtml(report.company)}</p>
    <dl class="summary">
      <div><dt>${escapeHtml(labels.claimant)}</dt><dd>${escapeHtml(report.claimant)}</dd></div>
      <div><dt>${escapeHtml(labels.period)}</dt><dd>${escapeHtml(report.dateFrom)} – ${escapeHtml(report.dateTo)}</dd></div>
      <div><dt>${escapeHtml(report.generatedOnIsUtc ? labels.generatedOnUtc : labels.generatedOn)}</dt><dd>${escapeHtml(report.generatedOn)}</dd></div>
    </dl>
  </header>
  <table><colgroup>${columnWidths}</colgroup><thead><tr>${headers}</tr></thead>${rows}</table>
  <dl class="totals"><dt>${escapeHtml(labels.total)}</dt>${totals}</dl>
  <section><h2>${escapeHtml(labels.approval)}</h2><div class="signatures">${signatures}</div></section>`;
  return htmlDocument(language, content, REPORT_CSS);
}

export function renderReceiptDividerHtml(
  row: Pick<ExpenseReportRow, 'number' | 'date' | 'category'>,
  language: RenderLanguage,
): string {
  const labels = expenseReportStrings[language];
  const content = `<h1>${escapeHtml(labels.receipt)} ${row.number}</h1>
    <dl>
      <dt>${escapeHtml(labels.date)}</dt><dd>${escapeHtml(row.date)}</dd>
      <dt>${escapeHtml(labels.category)}</dt><dd>${escapeHtml(row.category)}</dd>
    </dl>`;
  return htmlDocument(language, content, 'h1 { margin-top: 80mm; } dt { margin-top: 8px; }');
}

export function renderReceiptImageHtml(bytes: Buffer, mime: 'image/jpeg' | 'image/png'): string {
  return `<!doctype html>
<html>
<head>
  <style>
    body { margin: 0; }
    div {
      width: 188mm; height: 275mm;
      image-orientation: none;
      background: center / contain no-repeat url(data:${mime};base64,${bytes.toString('base64')});
    }
  </style>
</head>
<body><div></div></body>
</html>`;
}
