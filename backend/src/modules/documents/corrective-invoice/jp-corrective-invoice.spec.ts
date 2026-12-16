import { vi, type Mock } from 'vitest';
import prisma from '@/prisma/prisma.service';
import { logger } from '@/logger/logger.service';
import { assertJpCorrectionAllowed, resolveSupersedingInvoices } from './jp-corrective-invoice';

vi.mock('@/prisma/prisma.service', () => ({
  default: {
    company: { findUnique: vi.fn() },
    documentInstance: { findFirst: vi.fn() },
    documentPayment: { groupBy: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));
vi.mock('@/logger/logger.service', () => ({ logger: { warn: vi.fn() } }));

const data = { correctsInvoiceId: 'old' };
const find = prisma.documentInstance.findFirst as Mock;
beforeEach(() => {
  vi.resetAllMocks();
  (prisma.company.findUnique as Mock).mockResolvedValue({ countryCode: 'JP' });
  (prisma.documentPayment.groupBy as Mock).mockResolvedValue([]);
  find.mockResolvedValue(null);
});

it('reads one batch for Japan and chooses the highest number, never reinterpreting Polish KOR', async () => {
  const newest = { invoiceId: 'new', displayNumber: 'INV-3' };
  (prisma.$queryRaw as Mock).mockResolvedValue([
    { original: 'old', ...newest },
    { original: 'old', invoiceId: 'other', displayNumber: 'INV-2' },
  ]);
  expect(await resolveSupersedingInvoices('c', ['old', 'other'], 'JP')).toEqual(new Map([['old', newest]]));
  expect(logger.warn).toHaveBeenCalledOnce();
  expect(await resolveSupersedingInvoices('c', ['old'], 'PL')).toEqual(new Map());
  expect(prisma.$queryRaw).toHaveBeenCalledOnce();
  expect(prisma.company.findUnique).not.toHaveBeenCalled();
});

it.each(['validated', 'sent', 'imported'])('accepts an unpaid %s original', async (status) => {
  find.mockResolvedValueOnce({ status });
  await expect(assertJpCorrectionAllowed('c', data)).resolves.toBeUndefined();
});

it('rejects a missing or self reference', async () => {
  await expect(assertJpCorrectionAllowed('c', data, 'old')).rejects.toMatchObject({ status: 400 });
  expect(find).not.toHaveBeenCalled();
  await expect(assertJpCorrectionAllowed('c', data)).rejects.toMatchObject({ status: 400 });
  expect(find).toHaveBeenCalledWith(
    expect.objectContaining({ where: { companyId: 'c', typeId: 'invoice', id: 'old' } }),
  );
});

it.each(['draft', 'sending', 'send_failed', 'cancelled'])('rejects a %s original', async (status) => {
  find.mockResolvedValueOnce({ status });
  await expect(assertJpCorrectionAllowed('c', data)).rejects.toMatchObject({ status: 409 });
});

it('rejects payments, sent credits and occupied originals', async () => {
  find.mockResolvedValueOnce({ status: 'sent' });
  (prisma.documentPayment.groupBy as Mock).mockResolvedValueOnce([
    { documentId: 'old', _sum: { documentAmountMinor: 1 } },
  ]);
  await expect(assertJpCorrectionAllowed('c', data)).rejects.toThrow(/入金記録/);
  find.mockResolvedValueOnce({ status: 'sent' }).mockResolvedValueOnce({ status: 'sent' });
  await expect(assertJpCorrectionAllowed('c', data)).rejects.toThrow(/クレジットノート/);
  find
    .mockResolvedValueOnce({ status: 'sent' })
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ id: 'new' });
  await expect(assertJpCorrectionAllowed('c', data)).rejects.toThrow(/すでに修正版/);
});
