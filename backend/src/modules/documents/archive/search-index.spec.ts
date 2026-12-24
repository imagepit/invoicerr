import prisma from '@/prisma/prisma.service';
import { parseArchiveQuery, searchArchives, searchTypes } from './archive-search';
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
  it('does not match EUR 1000 within an inclusive JPY 1000 range', async () => {
    const { id: companyId } = await prisma.company.create({
      data: {
        name: 'Demo',
        foundedAt: new Date(0),
        address: '',
        postalCode: '',
        city: '',
        country: 'Japan',
        phone: '',
        email: 'demo@example.invalid',
      },
    });
    try {
      await prisma.documentArchive.createMany({
        data: ['JPY', 'EUR'].map((currency) => ({
          companyId,
          sourceTypeId: 'expense',
          kind: 'INBOUND_ORIGINAL' as const,
          contentHash: 'hash',
          uri: 'uri',
          artifacts: [],
          ...searchIndex('expense', { data: { currency, amount: 1000 } }),
        })),
      });
      const range = parseArchiveQuery({ amountMin: '1000', amountMax: '1000.00', currency: 'JPY' });
      expect((await searchArchives(companyId, range, searchTypes)).items).toMatchObject([
        { currency: 'JPY', amount: '1000' },
      ]);
    } finally {
      await prisma.company.delete({ where: { id: companyId } });
    }
  });

  it('prefers the historical date supplied at import', () => {
    const date = new Date('2024-01-01');
    expect(
      searchIndex('invoice', { data: { issueDate: '2025-01-01' } }, null, date).indexTransactionDate,
    ).toEqual(date);
  });
});
