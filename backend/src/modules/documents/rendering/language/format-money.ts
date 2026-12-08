// PDF rendering, document emails, and reminder emails share the same language-specific money format.
import { decimalsFor, formatMinor, fromMinor } from '@/utils/financial';
import type { RenderLanguage } from './supported-languages';

export function formatMoneyMinor(minor: number, currency: string | null, language: RenderLanguage): string {
  const code = currency || '—';
  return language === 'ja'
    ? formatMoneyMajor(fromMinor(minor, code), code, language)
    : formatMinor(minor, code);
}

export function formatMoneyMajor(
  amount: number,
  currency: string | null | undefined,
  language: RenderLanguage,
): string {
  const code = currency || '—';
  const fixed = amount.toFixed(decimalsFor(code));
  if (language !== 'ja' || code === '—') return `${fixed} ${code}`;

  const [integer, fraction] = fixed.split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const number = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  return code.toUpperCase() === 'JPY' ? `${number}円` : `${number} ${code}`;
}
