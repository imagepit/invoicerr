import { documentLabel, lineColumnHeader, pdfChromeStrings } from './pdf-chrome-strings';

describe('pdfChromeStrings', () => {
  it('labels a full replacement with its original date and number in Japanese', () => {
    const ja = pdfChromeStrings('ja');
    expect(ja.correctedDocumentTitle('請求書')).toBe('請求書《修正》');
    expect(ja.correctionOfInvoice('INV-0001', '2026年12月1日')).toBe(
      '2026年12月1日付 請求書（INV-0001）を修正したもの',
    );
  });
  // Locks in the pre-existing English literals `rendering/render-html.ts` hardcoded before this
  // feature existed — a regression here would silently change the DEFAULT (unlanguaged) PDF output
  // every existing render-html.spec.ts assertion already depends on.
  it("'en' matches the exact literals render-html.ts used before this feature existed", () => {
    const en = pdfChromeStrings('en');
    expect(en.status).toBe('Status');
    expect(en.date).toBe('Date');
    expect(en.totals).toBe('Totals');
    expect(en.net).toBe('Net');
    expect(en.total).toBe('Total');
    expect(en.yes).toBe('Yes');
    expect(en.no).toBe('No');
    expect(en.draftNoNumberYet).toBe('Draft — no number yet');
    expect(en.scanToPaySepa).toBe('Scan to pay (SEPA)');
    expect(en.vatOn('20', '100.00 EUR')).toBe('VAT 20% on 100.00 EUR');
  });

  // The distinguishing pair this feature's own e2e/report leans on: Italian "IVA" vs French "TVA" for
  // the exact same statutory concept (VAT) — proof the chrome vocabulary genuinely varies by language,
  // never a coincidence of two identical strings.
  it('the VAT line reads distinctly per language', () => {
    expect(pdfChromeStrings('it').vatOn('20', '100.00 EUR')).toBe('IVA 20% su 100.00 EUR');
    expect(pdfChromeStrings('fr').vatOn('20', '100.00 EUR')).toBe('TVA 20% sur 100.00 EUR');
    expect(pdfChromeStrings('de').vatOn('20', '100.00 EUR')).toBe('USt. 20% auf 100.00 EUR');
    expect(pdfChromeStrings('pl').vatOn('20', '100.00 EUR')).toBe('VAT 20% od 100.00 EUR');
    expect(pdfChromeStrings('pt').vatOn('20', '100.00 EUR')).toBe('IVA 20% sobre 100.00 EUR');
  });

  it('every supported language has its own non-English Yes/No pair (except the two that legitimately overlap)', () => {
    expect(pdfChromeStrings('fr').yes).toBe('Oui');
    expect(pdfChromeStrings('fr').no).toBe('Non');
    expect(pdfChromeStrings('it').yes).toBe('Sì');
    expect(pdfChromeStrings('de').yes).toBe('Ja');
    expect(pdfChromeStrings('de').no).toBe('Nein');
    expect(pdfChromeStrings('pt').yes).toBe('Sim');
    expect(pdfChromeStrings('pt').no).toBe('Não');
  });
});

// imagepit/invoicerr#4: Japanese, in the 国税庁 vocabulary of a qualified invoice.
describe("pdfChromeStrings('ja')", () => {
  const ja = pdfChromeStrings('ja');

  it('carries the Japanese headings of a quote and an invoice', () => {
    expect(documentLabel(ja, 'invoice', undefined, 'Invoice')).toBe('請求書');
    expect(documentLabel(ja, 'quote', undefined, 'Quote')).toBe('見積書');
    expect(documentLabel(ja, 'invoice', 'issueDate', 'Date')).toBe('請求日');
    expect(documentLabel(ja, 'invoice', 'dueDate', 'Due date')).toBe('支払期限');
    expect(ja.net).toBe('小計（税抜）');
    expect(ja.total).toBe('合計（税込）');
    expect(ja.vatOn('8', '1,000 JPY')).toBe('8%対象 1,000 JPY の消費税');
    expect(ja.identifierLabels).toEqual({ VAT: '登録番号', LEGAL_ID: '法人番号' });
    expect(lineColumnHeader({ key: 'vatRate', label: 'VAT rate' }, ja)).toBe('適用税率');
    expect(lineColumnHeader({ key: 'description', label: 'Designation' }, ja)).toBe('品名');
  });

  it('keeps a label a country overlay or a plugin renamed', () => {
    expect(documentLabel(ja, 'invoice', 'dueDate', 'Payment deadline')).toBe('Payment deadline');
    expect(documentLabel(ja, 'credit-note', undefined, 'Credit note')).toBe('Credit note');
  });

  it('formats a stored date as YYYY年M月D日 and leaves anything else alone', () => {
    expect(ja.formatDate?.('2026-12-07')).toBe('2026年12月7日');
    expect(ja.formatDate?.('2027-01-31T00:00:00.000Z')).toBe('2027年1月31日');
    expect(ja.formatDate?.('next week')).toBeNull();
  });

  it('is the only language with the reduced-rate mark, its legend, honorifics and a date format', () => {
    expect(ja.reducedRateMark).toBe('※');
    expect(ja.reducedRateNote).toBe('※は軽減税率対象');
    expect(ja.recipientHonorifics).toEqual({ company: '御中', individual: '様' });
    for (const language of ['en', 'fr', 'it', 'pl', 'de', 'pt'] as const) {
      const strings = pdfChromeStrings(language);
      expect(strings.reducedRateMark).toBeUndefined();
      expect(strings.reducedRateNote).toBeUndefined();
      expect(strings.recipientHonorifics).toBeUndefined();
      expect(strings.formatDate).toBeUndefined();
      expect(strings.documentLabels).toBeUndefined();
      expect(documentLabel(strings, 'invoice', undefined, 'Invoice')).toBe('Invoice');
    }
  });
});
