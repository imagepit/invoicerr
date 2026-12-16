import { searchIndex } from './search-index';

describe('archive search index', () => {
  it.each([
    ['JPY', 1000, 1200],
    ['EUR', 10, 12.0],
  ] as const)('records a tax-inclusive 1200 minor units in %s', (currency, unitPrice, expected) => {
    const data = { currency, issueDate: '2026-06-01', lines: [{ quantity: 1, unitPrice, vatRate: '20' }] };
    expect(searchIndex('invoice', { data, displayNumber: 'INV-1' }, 'Sample')).toMatchObject({
      indexTransactionDate: new Date('2026-06-01'),
      indexAmount: expected,
      indexCurrency: currency,
      indexDocumentNumber: 'INV-1',
      indexCounterparty: 'Sample',
    });
  });

  it('preserves supplier wording, a distinct linked name and the number', () => {
    const data = { supplier: 'Sample', supplierNumber: 'S-2', grossAmount: 12.345 };
    expect(searchIndex('received-invoice', { data }, 'Other')).toMatchObject({
      indexAmount: 12.345,
      indexCounterparty: 'Sample',
      indexCounterpartyAlias: 'Other',
      indexDocumentNumber: 'S-2',
    });
    expect(searchIndex('received-invoice', { data: { supplier: ' ' } }, 'Other')).toMatchObject({
      indexCounterparty: 'Other',
      indexCounterpartyAlias: null,
    });
  });

  it.each(['invoice', 'received-invoice', 'expense'])('does not invent missing %s fields', (typeId) => {
    expect(Object.values(searchIndex(typeId, { data: null }, '(unnamed client)'))).toEqual(
      Array(6).fill(null),
    );
  });
  it('prefers the historical date supplied at import', () => {
    const date = new Date('2024-01-01');
    expect(
      searchIndex('invoice', { data: { issueDate: '2025-01-01' } }, null, date).indexTransactionDate,
    ).toEqual(date);
  });
});
