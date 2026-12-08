import { describe, expect, it } from 'vitest';
import { formatMoneyMajor, formatMoneyMinor } from './format-money';

describe('money formatting', () => {
  it.each([
    [29418, 29418, 'JPY', '29,418円'],
    [-1000, -1000, 'JPY', '-1,000円'],
    [123450, 1234.5, 'EUR', '1,234.50 EUR'],
    [1234, 1234, 'KRW', '1,234 KRW'],
    [1234567, 1234.567, 'KWD', '1,234.567 KWD'],
    [10000, 100, '', '100.00 —'],
    [10000, 100, '—', '100.00 —'],
  ])('formats %s minor and %s major %s for Japanese', (minor, major, currency, expected) => {
    expect(formatMoneyMinor(minor, currency, 'ja')).toBe(expected);
    expect(formatMoneyMajor(major, currency, 'ja')).toBe(expected);
  });

  it('preserves the grouping and precision of non-Japanese output', () => {
    expect(formatMoneyMinor(29418, 'JPY', 'en')).toBe('29418 JPY');
    expect(formatMoneyMajor(1200, 'EUR', 'fr')).toBe('1200.00 EUR');
    expect(formatMoneyMinor(10000, null, 'en')).toBe('100.00 —');
    expect(formatMoneyMajor(100, undefined, 'fr')).toBe('100.00 —');
  });

  it('preserves toFixed rounding for major units', () => {
    expect(formatMoneyMajor(1234.565, 'EUR', 'ja')).toBe('1,234.57 EUR');
    expect(formatMoneyMajor(1.005, 'EUR', 'ja')).toBe('1.00 EUR');
    expect(formatMoneyMajor(1.005, 'EUR', 'en')).toBe('1.00 EUR');
  });
});
