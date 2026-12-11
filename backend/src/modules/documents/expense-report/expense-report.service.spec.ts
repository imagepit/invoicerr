import { NotFoundException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import prisma from '@/prisma/prisma.service';
import { Prisma } from '../../../../prisma/generated/prisma/client';
import { AttachmentsService } from '../attachments/attachments.service';
import { renderPdf } from '../rendering/render-pdf';
import { ExpenseReportService } from './expense-report.service';

vi.mock('../rendering/render-pdf', () => ({ renderPdf: vi.fn() }));

const claimant = 'report-spec-claimant';
const query = { claimant, dateFrom: '2026-11-01', dateTo: '2026-11-30' };
const attributes = {
  name: 'Spec Company',
  foundedAt: new Date('2020-01-01'),
  address: '1 Test Street',
  postalCode: '100-0001',
  city: 'Test City',
  country: 'Japan',
  countryCode: 'JP',
  phone: '0000000000',
  email: 'report-company@example.test',
  language: 'en',
};
const expense = {
  claimant,
  date: '2026-11-05',
  category: 'travel',
  description: 'Rail ticket',
  amount: 0.1,
  currency: 'EUR',
};
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2sAAAAASUVORK5CYII=',
  'base64',
);

async function pdfBytes(...widths: number[]) {
  const pdf = await PDFDocument.create();
  for (const width of widths) pdf.addPage([width, 400]);
  return Buffer.from(await pdf.save());
}

describe('ExpenseReportService', () => {
  const attachments = new AttachmentsService();
  const download = vi.spyOn(attachments, 'download');
  const service = new ExpenseReportService(attachments);
  let companyId: string;
  let otherCompanyId: string;

  beforeAll(async () => {
    const company = await prisma.company.create({ data: attributes });
    companyId = company.id;
    const otherCompany = await prisma.company.create({
      data: { ...attributes, name: 'Other Company', language: 'ja' },
    });
    otherCompanyId = otherCompany.id;
    await prisma.user.create({
      data: {
        id: claimant,
        firstname: 'Sample',
        lastname: 'Claimant',
        email: 'report-claimant@example.test',
      },
    });
    await prisma.expenseCategory.create({
      data: { companyId, key: 'travel', label: 'Archived rail', archivedAt: new Date('2026-12-01') },
    });
  });

  beforeEach(async () => {
    await prisma.documentInstance.deleteMany({ where: { companyId: { in: [companyId, otherCompanyId] } } });
    download.mockReset();
    vi.mocked(renderPdf)
      .mockReset()
      .mockImplementation(async (html) => {
        if (!html.includes('data:image/')) return pdfBytes(html.includes('Expense report') ? 300 : 310);
        const pdf = await PDFDocument.create();
        const page = pdf.addPage([320, 400]);
        page.drawImage(await pdf.embedPng(pixel));
        return Buffer.from(await pdf.save());
      });
  });

  afterAll(async () => {
    await prisma.company.deleteMany({ where: { id: { in: [companyId, otherCompanyId].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { id: claimant } });
  });

  function document(data: Prisma.InputJsonObject, owner = companyId, typeId = 'expense') {
    return { companyId: owner, typeId, data: { ...expense, ...data } };
  }

  function save(data: Prisma.InputJsonObject) {
    return prisma.documentInstance.create({ data: document(data) });
  }

  it('selects the claimant, company, type, UTC dates and category, then sorts and totals per currency', async () => {
    await prisma.documentInstance.createMany({
      data: [
        document({ date: '2026-11-30T23:59:59Z', description: 'Last rail', amount: 1000, currency: 'JPY' }),
        document({ date: '2026-11-01T00:43:00Z', description: 'First rail' }),
        document({ description: 'Middle rail', amount: 0.2 }),
        {
          companyId,
          typeId: 'expense',
          data: { date: expense.date, category: 'travel', description: 'No claimant' },
        },
        document({ claimant: 'other-person', description: 'Wrong claimant' }),
        document({ description: 'Wrong company' }, otherCompanyId),
        document({ description: 'Wrong type' }, companyId, 'invoice'),
        document({ date: '2026-11-01T00:30:00+01:00', description: 'Outside period' }),
        document({ category: 'meals', description: 'Wrong category' }),
      ],
    });

    await service.generatePdf(companyId, { ...query, category: 'travel' });

    const html = vi.mocked(renderPdf).mock.calls[0]?.[0] ?? '';
    expect(html).toContain('Sample Claimant');
    expect(html).toContain('Archived rail');
    expect(html).toContain('0.30 EUR');
    expect(html).toContain('1,000 JPY');
    expect(html).toMatch(/First rail[\s\S]*Middle rail[\s\S]*Last rail/);
    for (const excluded of [
      'No claimant',
      'Wrong claimant',
      'Wrong company',
      'Wrong type',
      'Outside period',
      'Wrong category',
    ]) {
      expect(html).not.toContain(excluded);
    }
  });

  it('falls back to the claimant ID and includes expenses without a category', async () => {
    await save({ claimant: 'former-member', category: null });
    await service.generatePdf(companyId, { ...query, claimant: 'former-member' });
    expect(renderPdf).toHaveBeenCalledWith(expect.stringContaining('former-member'));
  });

  it('prints the surname first and the supplied issue date without UTC in Japanese', async () => {
    await prisma.documentInstance.create({ data: document({}, otherCompanyId) });
    const generatedOn = '2026-12-01';
    const datedQuery = { ...query, generatedOn };
    await service.generatePdf(otherCompanyId, datedQuery);

    const html = vi.mocked(renderPdf).mock.calls[0]?.[0] ?? '';
    expect(html).toContain('Claimant Sample');
    expect(html).toContain(`<dt>出力日</dt><dd>${generatedOn}</dd>`);
  });

  it('prints the current UTC day with the UTC label when generatedOn is omitted', async () => {
    await save({});
    const utcDay = new Date().toISOString().slice(0, 10);
    await service.generatePdf(companyId, query);

    expect(renderPdf).toHaveBeenCalledWith(
      expect.stringContaining(`<dt>Date issued (UTC)</dt><dd>${utcDay}</dd>`),
    );
  });

  it('copies all PDF pages and gives image receipts one page after each corresponding divider', async () => {
    await save({
      date: '2026-11-15',
      attachment: { fileRef: 'second', fileName: 'photo.png', mime: 'image/png' },
    });
    await save({
      date: '2026-11-02',
      attachment: { fileRef: 'first', fileName: 'receipt.pdf', mime: 'application/pdf' },
    });
    download
      .mockResolvedValueOnce({ bytes: await pdfBytes(411, 412), mime: 'application/pdf' })
      .mockResolvedValueOnce({ bytes: pixel, mime: 'image/png' });

    const pdf = await PDFDocument.load(await service.generatePdf(companyId, query));

    expect(pdf.getPages().map((page) => page.getWidth())).toEqual([300, 310, 411, 412, 310, 320]);
    expect(download.mock.calls).toEqual([
      [companyId, 'first', 'application/pdf'],
      [companyId, 'second', 'image/png'],
    ]);
    expect(renderPdf).toHaveBeenCalledWith(expect.stringContaining('Receipt 1'));
    expect(renderPdf).toHaveBeenCalledWith(expect.stringContaining('Receipt 2'));
  });

  it.each(['image/webp', 'application/xml', 'text/xml'])(
    'identifies an unsupported %s receipt',
    async (mime) => {
      const { id } = await save({ attachment: { fileRef: 'file', fileName: 'receipt', mime } });
      const result = service.generatePdf(companyId, query);
      await expect(result).rejects.toThrow(id);
      await expect(result).rejects.toThrow('unsupported');
      expect(download).not.toHaveBeenCalled();
    },
  );

  it('identifies a receipt that cannot be read', async () => {
    const { id } = await save({
      attachment: { fileRef: 'missing', fileName: 'receipt.pdf', mime: 'application/pdf' },
    });
    download.mockRejectedValue(new NotFoundException('Missing file'));
    const result = service.generatePdf(companyId, query);
    await expect(result).rejects.toThrow(id);
    await expect(result).rejects.toThrow('could not read');
  });

  it('identifies a corrupt PDF receipt', async () => {
    const { id } = await save({
      attachment: { fileRef: 'broken', fileName: 'receipt.pdf', mime: 'application/pdf' },
    });
    download.mockResolvedValue({ bytes: Buffer.from('not a PDF'), mime: 'application/pdf' });
    const result = service.generatePdf(companyId, query);
    await expect(result).rejects.toThrow(id);
    await expect(result).rejects.toThrow('invalid PDF');
  });

  it('refuses an empty result and does not render a PDF', async () => {
    await expect(service.generatePdf(companyId, query)).rejects.toThrow('No expenses');
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('allows 200 expenses and refuses 201 that match the report filters', async () => {
    await prisma.documentInstance.createMany({
      data: Array.from({ length: 200 }, () => ({ companyId, typeId: 'expense', data: expense })),
    });
    expect(await service.generatePdf(companyId, query)).toBeInstanceOf(Buffer);
    await save({});
    vi.mocked(renderPdf).mockClear();

    await expect(service.generatePdf(companyId, query)).rejects.toThrow(/200.+narrower/i);
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('refuses receipts whose total exceeds 50 MiB', async () => {
    const bytes = Buffer.alloc(10 * 1024 * 1024);
    (await pdfBytes(400)).copy(bytes);
    for (let index = 0; index < 6; index++) {
      await save({
        attachment: { fileRef: String(index), fileName: 'receipt.pdf', mime: 'application/pdf' },
      });
    }
    download.mockResolvedValue({ bytes, mime: 'application/pdf' });

    await expect(service.generatePdf(companyId, query)).rejects.toThrow(/50 MiB.+narrower/i);
  });
});
