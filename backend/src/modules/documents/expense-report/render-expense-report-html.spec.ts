import { SUPPORTED_RENDER_LANGUAGES } from '../rendering/language/supported-languages';
import { renderExpenseReportHtml, renderReceiptDividerHtml } from './render-expense-report-html';

const row = {
  number: 2,
  date: '2026-11-03',
  category: 'Travel <Rail>',
  description: 'Ticket <script>alert(1)</script>',
  departure: 'A & A',
  arrival: 'B < C',
  route: 'Line "R"',
  tripType: 'round-trip' as const,
  notes: 'Memo <b>one</b>',
  amount: 1540,
  currency: 'JPY',
  hasReceipt: true,
};

const report = {
  company: 'Dummy & Co',
  claimant: 'Sample <Person>',
  dateFrom: '2026-11-01',
  dateTo: '2026-11-30',
  generatedOn: '2026-12-01',
  generatedOnIsUtc: false,
  rows: [row],
  totals: [{ amount: 1540, currency: 'JPY' }],
};

describe('expense report HTML', () => {
  it('prints a Japanese report with embedded glyphs, a receipt reference and approval fields', () => {
    const html = renderExpenseReportHtml(report, 'ja');

    for (const text of [
      '経費精算書',
      '申請者',
      '期間',
      '<dt>出力日</dt>',
      '区間',
      '経路',
      '往復',
      '合計',
      '承認者',
      '押印・署名',
      '領収書',
      'InvoicerrBrandNotoSansJP',
      'data:font/woff2;base64,',
      '1,540 JPY',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toMatch(/<td[^>]*>2<\/td>/);
  });

  it.each(SUPPORTED_RENDER_LANGUAGES)('labels only the UTC issue date with UTC in %s', (language) => {
    const utcReport = { ...report, generatedOnIsUtc: true };
    const issuedDateLabel = /<dt>([^<]+)<\/dt><dd>2026-12-01<\/dd>/;
    expect(renderExpenseReportHtml(report, language).match(issuedDateLabel)?.[1]).toMatch(/^(?!.*UTC).+$/);
    expect(renderExpenseReportHtml(utcReport, language).match(issuedDateLabel)?.[1]).toContain('UTC');
  });

  it('escapes company, claimant, and user-entered row text in the English report', () => {
    const html = renderExpenseReportHtml(report, 'en');

    for (const text of [
      'Expense report',
      'Round trip',
      'Dummy &amp; Co',
      'Sample &lt;Person&gt;',
      'Travel &lt;Rail&gt;',
      '&lt;script&gt;',
      'A &amp; A',
      'B &lt; C',
      'Line &quot;R&quot;',
      'Memo &lt;b&gt;one&lt;/b&gt;',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>one</b>');
  });

  it('identifies the receipt by its row number, date and escaped category', () => {
    expect(renderReceiptDividerHtml(row, 'ja')).toContain('領収書 2');
    const divider = renderReceiptDividerHtml(row, 'en');
    expect(divider).toContain('Receipt 2');
    expect(divider).toContain(row.date);
    expect(divider).toContain('Travel &lt;Rail&gt;');
  });
});
