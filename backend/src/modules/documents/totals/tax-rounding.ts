/**
 * How the VAT amount of ONE rate's aggregated base is rounded to a whole minor unit
 * (imagepit/invoicerr#3). `compute-totals.ts` computes VAT once per rate, on the sum of that rate's
 * discounted nets (its own header, "VAT is computed PER RATE on the AGGREGATED ... BASE"), and that
 * one rounding used to be a hard-coded `Math.round`. Some countries leave the rounding METHOD to the
 * seller: Japan's qualified-invoice rules round once per rate per invoice, and the business picks
 * truncation, round-half-up or round-up (see `countries/data/jp.json`'s own `taxRounding` section for
 * the sourced text). Truncation is what most Japanese businesses use, so a company that never chose
 * cannot simply be left on `Math.round`.
 *
 * Three layers, resolved in this order by `resolveTaxRoundingMode`:
 *   1. the company's own explicit choice (`Company.taxRoundingMode`, NULL = "follow my country");
 *   2. the country's own default (`countries/data/<cc>.json`, section `taxRounding`);
 *   3. `HALF_UP` - exactly what `Math.round` always did for a positive amount, so a country with no
 *      section and a company with no choice compute byte-for-byte the same VAT as before this file.
 *
 * The resolved mode is RECORDED on the document's own `data.taxRoundingMode` when it is saved
 * (`documents.service.ts#runAction`), never re-resolved at read time: a company that later switches
 * its setting must not see the VAT of an invoice it already issued change under it. A document with
 * no recorded mode - every document saved before this field existed - reads as `HALF_UP`, again
 * exactly the arithmetic it was issued with. For the same reason, a company that never chose a mode,
 * of a country with no `taxRounding` section, records nothing at all and saves the same bytes as
 * before this file existed.
 *
 * Only the per-rate breakdown (`VatBreakdownEntry.vatMinor`, the official VAT sum) is rounded with
 * the mode. `LineTotal.vatMinor` stays the indicative, per-line `Math.round` figure it always was.
 *
 * Kept free of any import from `countries/` on purpose: `countries/data/all.ts` imports the validator
 * below, and `compute-totals.ts` imports the rounding, so a lookup of the country catalog from HERE
 * would close an import cycle. Callers that need the country's section look it up themselves and pass
 * it to `resolveTaxRoundingMode`.
 */
import { BadRequestException } from '@nestjs/common';

import { assertValidPolicyProvenance, PolicyProvenance } from '../country-policy/schema';

export const TAX_ROUNDING_MODES = ['FLOOR', 'HALF_UP', 'CEIL'] as const;
export type TaxRoundingMode = (typeof TAX_ROUNDING_MODES)[number];

/** What a country with no `taxRounding` section and a company with no choice get: `Math.round`. */
export const DEFAULT_TAX_ROUNDING_MODE: TaxRoundingMode = 'HALF_UP';

/** The key the resolved mode is recorded under in a document's own `data`. An undeclared key, like
 *  `received-invoices/line-totals-check.ts`'s `lineTotalWarnings`: no descriptor field carries it, so
 *  no form shows it and `validateAgainstDescriptor` never judges it. */
export const TAX_ROUNDING_DATA_KEY = 'taxRoundingMode';

/** The `taxRounding` section of `countries/data/<cc>.json`. */
export interface CountryTaxRoundingFile {
  /** ISO 3166-1 alpha-2, uppercase, must match the file's own `countryCode` (`data/all.ts`). */
  countryCode: string;
  /** The mode a company of this country gets until it chooses one itself. */
  defaultMode: TaxRoundingMode;
  provenance: PolicyProvenance;
  /** Free-form caveats, same convention as every sibling section's own `notes`. */
  notes?: string;
}

export function isTaxRoundingMode(value: unknown): value is TaxRoundingMode {
  return typeof value === 'string' && (TAX_ROUNDING_MODES as readonly string[]).includes(value);
}

/**
 * Rounds a non-integer VAT amount in minor units to a whole one. `HALF_UP` is `Math.round` itself
 * (never a re-implementation), which is what keeps every existing country's figures identical. The
 * amounts reaching this are always non-negative in practice (a credit note carries positive lines);
 * for a negative amount `FLOOR`/`CEIL` keep their mathematical meaning (toward -∞ / +∞).
 *
 * `FLOOR`/`CEIL` first snap to 1e-9 so a product that is mathematically an integer but lands a hair
 * off in binary floating point (e.g. `3700 * 8 / 100`) is never pushed a whole yen down or up.
 */
export function roundTaxAmount(amountMinor: number, mode: TaxRoundingMode): number {
  if (mode === 'HALF_UP') return Math.round(amountMinor);
  const snapped = Math.round(amountMinor * 1e9) / 1e9;
  return mode === 'FLOOR' ? Math.floor(snapped) : Math.ceil(snapped);
}

/** The mode recorded on a document's own `data`, or `HALF_UP` when none (or an unknown value) is
 *  recorded - see this file's own header on why a document without one keeps `Math.round`. */
export function taxRoundingModeOf(data: Record<string, unknown> | null | undefined): TaxRoundingMode {
  const recorded = data?.[TAX_ROUNDING_DATA_KEY];
  return isTaxRoundingMode(recorded) ? recorded : DEFAULT_TAX_ROUNDING_MODE;
}

/** `data` without the recorded mode, which reads as HALF_UP (see `taxRoundingModeOf`). Returns `data`
 *  itself when it carries no such key, so an untouched document keeps its exact identity. */
export function withoutTaxRoundingMode(data: Record<string, unknown>): Record<string, unknown> {
  if (!(TAX_ROUNDING_DATA_KEY in data)) return data;
  const copy = { ...data };
  delete copy[TAX_ROUNDING_DATA_KEY];
  return copy;
}

/** Company choice → country default → `HALF_UP`; see this file's own header. `companyMode` is the raw
 *  column (`String?`), so anything but one of the three modes reads as "not chosen". */
export function resolveTaxRoundingMode(
  companyMode: string | null | undefined,
  countrySection: CountryTaxRoundingFile | undefined,
): TaxRoundingMode {
  if (isTaxRoundingMode(companyMode)) return companyMode;
  if (countrySection && isTaxRoundingMode(countrySection.defaultMode)) return countrySection.defaultMode;
  return DEFAULT_TAX_ROUNDING_MODE;
}

/**
 * The settings API's input check for `Company.taxRoundingMode`: `undefined` leaves the column alone,
 * `null` or "" clears it back to "follow my country", anything else must be one of the three modes.
 * Same shape as `payment-terms/resolve-payment-terms.ts#normalizeDueMode`.
 */
export function normalizeTaxRoundingModeInput(
  value: string | null | undefined,
): TaxRoundingMode | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
  if (!isTaxRoundingMode(value)) {
    throw new BadRequestException(
      `taxRoundingMode must be one of ${TAX_ROUNDING_MODES.join(', ')} (or empty), not "${String(value)}".`,
    );
  }
  return value;
}

export class InvalidTaxRoundingSectionError extends Error {}

/** The load-time gate for a country's `taxRounding` section (`countries/data/all.ts`): a known mode
 *  and a real provenance, never a guessed default. */
export function assertValidTaxRoundingSection(section: CountryTaxRoundingFile, context: string): void {
  if (!isTaxRoundingMode(section.defaultMode)) {
    throw new InvalidTaxRoundingSectionError(
      `${context}: "taxRounding.defaultMode" must be one of ${TAX_ROUNDING_MODES.join(', ')}, not ` +
        `"${String(section.defaultMode)}".`,
    );
  }
  assertValidPolicyProvenance(section.provenance, `${context}: taxRounding`, 'a tax-rounding default');
}
