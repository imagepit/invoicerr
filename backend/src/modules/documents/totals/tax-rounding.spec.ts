/**
 * imagepit/invoicerr#3 - the per-rate VAT rounding modes and the order they are resolved in. See
 * `./tax-rounding.ts`'s own header.
 */
import { BadRequestException } from '@nestjs/common';

import {
  assertValidTaxRoundingSection,
  CountryTaxRoundingFile,
  normalizeTaxRoundingModeInput,
  resolveTaxRoundingMode,
  roundTaxAmount,
  taxRoundingModeOf,
  withoutTaxRoundingMode,
} from './tax-rounding';

const JP_SECTION: CountryTaxRoundingFile = {
  countryCode: 'JP',
  defaultMode: 'FLOOR',
  provenance: { kind: 'legal', sourceText: 'Fixture statutory text.', sourceCheckedAt: '2026-12-04' },
};

describe('roundTaxAmount', () => {
  it('rounds 8% of 3,969 yen (317.52) to 317 / 318 / 318', () => {
    const vat = (3969 * 8) / 100;
    expect(roundTaxAmount(vat, 'FLOOR')).toBe(317);
    expect(roundTaxAmount(vat, 'HALF_UP')).toBe(318);
    expect(roundTaxAmount(vat, 'CEIL')).toBe(318);
  });

  it('rounds 10% of 3,702 yen (370.2) to 370 / 370 / 371', () => {
    const vat = (3702 * 10) / 100;
    expect(roundTaxAmount(vat, 'FLOOR')).toBe(370);
    expect(roundTaxAmount(vat, 'HALF_UP')).toBe(370);
    expect(roundTaxAmount(vat, 'CEIL')).toBe(371);
  });

  it('HALF_UP is Math.round itself, a half included', () => {
    for (const amount of [0, 0.5, 1.5, 2.4999, 12.5, 317.52, 1234.5]) {
      expect(roundTaxAmount(amount, 'HALF_UP')).toBe(Math.round(amount));
    }
  });

  it('never moves an amount that is already whole, even one a hair off in binary floating point', () => {
    // 0.1 * 3 is 0.30000000000000004 in IEEE 754: a bare Math.ceil would make 1 of it.
    expect(roundTaxAmount(0.1 * 3 * 10, 'CEIL')).toBe(3);
    expect(roundTaxAmount(0.7 * 10 * 10, 'FLOOR')).toBe(70);
    for (const mode of ['FLOOR', 'HALF_UP', 'CEIL'] as const) {
      expect(roundTaxAmount(296, mode)).toBe(296);
      expect(roundTaxAmount(0, mode)).toBe(0);
    }
  });
});

describe('taxRoundingModeOf - the mode recorded on a document', () => {
  it('reads a recorded mode', () => {
    expect(taxRoundingModeOf({ taxRoundingMode: 'FLOOR' })).toBe('FLOOR');
    expect(taxRoundingModeOf({ taxRoundingMode: 'CEIL' })).toBe('CEIL');
  });

  it('reads HALF_UP for a document with none, or with a value no mode has', () => {
    expect(taxRoundingModeOf({})).toBe('HALF_UP');
    expect(taxRoundingModeOf(undefined)).toBe('HALF_UP');
    expect(taxRoundingModeOf({ taxRoundingMode: 'floor' })).toBe('HALF_UP');
    expect(taxRoundingModeOf({ taxRoundingMode: 7 })).toBe('HALF_UP');
  });
});

describe('resolveTaxRoundingMode - company choice, then country default, then HALF_UP', () => {
  it("takes the company's own choice over its country's default", () => {
    expect(resolveTaxRoundingMode('HALF_UP', JP_SECTION)).toBe('HALF_UP');
    expect(resolveTaxRoundingMode('CEIL', JP_SECTION)).toBe('CEIL');
  });

  it("falls back to the country's default when the company chose nothing (or something unknown)", () => {
    expect(resolveTaxRoundingMode(null, JP_SECTION)).toBe('FLOOR');
    expect(resolveTaxRoundingMode(undefined, JP_SECTION)).toBe('FLOOR');
    expect(resolveTaxRoundingMode('BANKERS', JP_SECTION)).toBe('FLOOR');
  });

  it('falls back to HALF_UP for a country with no taxRounding section', () => {
    expect(resolveTaxRoundingMode(null, undefined)).toBe('HALF_UP');
    expect(resolveTaxRoundingMode('FLOOR', undefined)).toBe('FLOOR');
  });
});

describe('normalizeTaxRoundingModeInput - the settings API input', () => {
  it('leaves the column alone for undefined, clears it for null or ""', () => {
    expect(normalizeTaxRoundingModeInput(undefined)).toBeUndefined();
    expect(normalizeTaxRoundingModeInput(null)).toBeNull();
    expect(normalizeTaxRoundingModeInput('  ')).toBeNull();
  });

  it('accepts the three modes and refuses anything else with a 400', () => {
    expect(normalizeTaxRoundingModeInput('FLOOR')).toBe('FLOOR');
    expect(normalizeTaxRoundingModeInput('HALF_UP')).toBe('HALF_UP');
    expect(normalizeTaxRoundingModeInput('CEIL')).toBe('CEIL');
    expect(() => normalizeTaxRoundingModeInput('ROUND')).toThrow(BadRequestException);
  });
});

describe('withoutTaxRoundingMode', () => {
  it('drops the key, and returns the same object when there is none', () => {
    const data = { currency: 'JPY' };
    expect(withoutTaxRoundingMode(data)).toBe(data);
    expect(withoutTaxRoundingMode({ currency: 'JPY', taxRoundingMode: 'FLOOR' })).toEqual({
      currency: 'JPY',
    });
  });
});

describe('assertValidTaxRoundingSection', () => {
  it('accepts a known mode with a provenance', () => {
    expect(() => assertValidTaxRoundingSection(JP_SECTION, 'jp.json')).not.toThrow();
  });

  it('refuses an unknown mode and a missing provenance', () => {
    expect(() =>
      assertValidTaxRoundingSection({ ...JP_SECTION, defaultMode: 'ROUND' as never }, 'jp.json'),
    ).toThrow(/defaultMode/);
    expect(() =>
      assertValidTaxRoundingSection({ ...JP_SECTION, provenance: undefined as never }, 'jp.json'),
    ).toThrow(/no valid provenance/);
  });
});
