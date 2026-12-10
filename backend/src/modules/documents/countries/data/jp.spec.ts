/**
 * Pins the values of Japan's own file (`jp.json`, imagepit/invoicerr#2) that a later edit could
 * quietly water down: the consumption-tax rate ladder, the registration-number shape, the number
 * formats, the registration-number label, the absence of a mention and the retention bound. Each value is sourced in the file itself
 * (e-Gov 法令検索 and 国税庁 guidance, read 2026-12-04); this spec only makes a change to any of them a
 * named failure instead of a silent diff.
 */
import { describe, expect, it } from 'vitest';

import { computeRetention } from '../../archive/retention/compute-retention';
import { defaultComposedCountryCatalog } from '../registry';

const jp = defaultComposedCountryCatalog.get('JP');

function section<K extends keyof NonNullable<typeof jp>>(key: K): NonNullable<NonNullable<typeof jp>[K]> {
  const value = jp?.[key];
  if (!value) throw new Error(`jp.json has no "${String(key)}" section`);
  return value as NonNullable<NonNullable<typeof jp>[K]>;
}

describe('countries/data/jp.json: consumption tax rates', () => {
  it('offers 10% standard, 8% reduced, export exemption (zero) and non-taxable (exempt), in that order', () => {
    const rates = section('vatRates').rates.map((r) => [r.id, r.rate, r.category]);
    expect(rates).toEqual([
      ['jp-standard', 10, 'STANDARD'],
      ['jp-reduced', 8, 'REDUCED'],
      ['jp-export', 0, 'ZERO'],
      ['jp-exempt', 0, 'EXEMPT'],
    ]);
  });

  it('sources every rate to a quoted legal text, never an unverified guess', () => {
    for (const rate of section('vatRates').rates) {
      expect(rate.provenance.kind).toBe('legal');
    }
  });

  it('cites 消費税法 第七条 for the export exemption and 第六条 for the non-taxable supplies', () => {
    const byId = Object.fromEntries(section('vatRates').rates.map((r) => [r.id, r]));
    const quote = (id: string) => {
      const p = byId[id].provenance;
      return p.kind === 'legal' ? p.sourceText : '';
    };
    expect(quote('jp-export')).toMatch(/第七条/);
    expect(quote('jp-exempt')).toMatch(/第六条/);
  });

  it('keeps 不課税 (out of scope) off the ladder: it is a line with no rate, said so in the notes', () => {
    expect(section('vatRates').rates.some((r) => r.label === '不課税')).toBe(false);
    expect(section('vatRates').notes).toMatch(/不課税/);
    expect(section('vatRates').notes).toMatch(/null/);
  });

  it('declares consumption tax as a VAT-kind tax with no domestic zero rate', () => {
    const tax = section('taxSystem');
    expect(tax.kind).toBe('VAT');
    expect(tax.hasDomesticZeroRate).toBe(false);
    expect(tax.notes).toMatch(/仕入税額控除/);
  });

  it('keeps JPY as the national currency and prints no conversion', () => {
    const rule = section('vatCurrency').rule;
    expect(rule.nationalCurrency).toBe('JPY');
    expect(rule.requiredOnInvoice).toBe(false);
  });
});

describe('countries/data/jp.json: registration number (適格請求書発行事業者登録番号)', () => {
  const scheme = () => section('identifiers').schemes.find((s) => s.scheme === 'VAT');
  const pattern = () => new RegExp(scheme()?.pattern ?? '^$');

  it('accepts "T" followed by exactly 13 digits', () => {
    for (const value of ['T1234567890123', 'T0000000000000', 'T9876543210987']) {
      expect(pattern().test(value)).toBe(true);
    }
  });

  it('refuses every other shape', () => {
    for (const value of [
      '1234567890123', // no T
      't1234567890123', // lowercase t
      'T123456789012', // 12 digits
      'T12345678901234', // 14 digits
      'T-1234567890123', // hyphen: shown on paper by the 国税庁 Q&A, but not the stored form
      'Ｔ1234567890123', // full-width T
      'T12345678901a3',
      ' T1234567890123',
    ]) {
      expect(pattern().test(value)).toBe(false);
    }
  });

  it('is optional, and no invoice requirement refuses Validate without it (plan v5)', () => {
    expect(scheme()?.required).toBe(false);
    expect(section('identifiers').invoiceRequirements ?? []).toEqual([]);
  });

  it('is labelled 登録番号, the statutory term, in every document language (imagepit/invoicerr#4)', () => {
    expect(scheme()?.label).toBe('登録番号');
  });

  it('carries the help keys and a demo generator matching its own pattern', () => {
    expect(scheme()?.helpTextKey).toBe('settings.identifiers.help.JP.VAT');
    expect(scheme()?.helpText).toBeTruthy();
    expect(scheme()?.demoGenerator).toEqual({ id: 'template', template: 'T{digits:13}' });
  });

  it('offers the corporate number (法人番号) as an optional 13-digit identifier', () => {
    const legalId = section('identifiers').schemes.find((s) => s.scheme === 'LEGAL_ID');
    expect(legalId?.required).toBe(false);
    expect(new RegExp(legalId?.pattern ?? '^$').test('1234567890123')).toBe(true);
    expect(new RegExp(legalId?.pattern ?? '^$').test('T1234567890123')).toBe(false);
  });
});

describe('countries/data/jp.json: policy and number formats', () => {
  it('offers only quotes, invoices, credit notes, received invoices, and expenses', () => {
    expect(section('policy').documentTypes).toEqual([
      'quote',
      'invoice',
      'credit-note',
      'received-invoice',
      'expense',
    ]);
  });

  it('allows every declared rule, and narrows invoice.save-draft to drafts on 消費税法 第五十七条の四 第四項', () => {
    const rules = section('policy').rules;
    expect(rules.every((r) => r.allowed)).toBe(true);
    const saveDraft = rules.find((r) => r.typeId === 'invoice' && r.actionId === 'save-draft');
    expect(saveDraft?.statuses).toEqual(['draft']);
    expect(saveDraft?.provenance.kind === 'legal' && saveDraft.provenance.sourceText).toMatch(
      /修正した適格請求書/,
    );
  });

  it('numbers quotes, invoices and credit notes by year and a running number, never reset', () => {
    const formats = Object.fromEntries(section('policy').numberFormats!.formats.map((f) => [f.typeId, f]));
    expect(formats.quote.pattern).toBe('QUOTE-{year}-{number:4}');
    expect(formats.invoice.pattern).toBe('INVOICE-{year}-{number:4}');
    expect(formats['credit-note'].pattern).toBe('CN-{year}-{number:4}');
    for (const typeId of ['quote', 'invoice', 'credit-note']) {
      expect(formats[typeId].reset).toBe('never');
      expect(formats[typeId].constrainedBy).toEqual([]);
      // Japanese law asks for no number at all, so nothing here may claim a legal source.
      expect(formats[typeId].resetProvenance.kind).toBe('unverified');
    }
  });

  it('declares no numbering constraint and an unverified credit-note numbering fact', () => {
    const policy = section('policy');
    expect(policy.numberFormats!.constraints).toEqual([]);
    expect(policy.numbering).toHaveLength(1);
    expect(policy.numbering![0].typeId).toBe('credit-note');
    expect(policy.numbering![0].provenance.kind).toBe('unverified');
  });
});

describe('countries/data/jp.json: invoice notes', () => {
  // imagepit/invoicerr#4: the reduced-rate legend left this file. The Japanese PDF strings print the
  // ※ mark and its legend only when a line is at the reduced rate; a country mention would print the
  // legend on every Japanese company's document, in every language, whether or not a line carries ※.
  it('declares no mention', () => {
    expect(jp?.mentions).toBeUndefined();
  });
});

describe('countries/data/jp.json: retention', () => {
  it('declares one 8-year rule counted from a safe stand-in for the business-year end', () => {
    expect(section('retention').rules).toEqual([
      expect.objectContaining({ years: 8, origin: 'fiscalYearEndUnknownSafe' }),
    ]);
    expect(section('retention').rules[0].legalRef).toMatch(/法人税法施行規則 第五十九条/);
  });

  it('keeps an invoice issued 2026-04-01 until 2035-04-01: never earlier than the statutory end', () => {
    // Worst statutory case: business year ending 2027-03-31, filing deadline extended to four months
    // after it (2 + 2 months) -> 2027-07-31, plus 7 years -> 2034-07-31. The bound is later.
    const { retentionUntil } = computeRetention(
      section('retention'),
      new Date('2026-04-02T00:00:00Z'),
      new Date('2026-04-01T00:00:00Z'),
    );
    expect(retentionUntil?.toISOString().slice(0, 10)).toBe('2035-04-01');
    expect(retentionUntil!.getTime()).toBeGreaterThan(new Date('2034-07-31T00:00:00Z').getTime());
  });
});

describe('countries/data/jp.json: correction routes', () => {
  it('lists all eleven routes, sourcing only the credit note and the corrected invoice', () => {
    const routes = section('correctionRoutes').routes;
    expect(routes).toHaveLength(11);
    const sourced = routes.filter((r) => r.status !== 'unverified').map((r) => [r.routeId, r.status]);
    expect(sourced).toEqual([
      ['CREDIT_NOTE', 'allowed'],
      ['CORRECTIVE_INVOICE', 'required'],
    ]);
    expect(routes.find((r) => r.routeId === 'CANCEL_AND_REPLACE')?.locallyImplementable).toBeUndefined();
  });
});
