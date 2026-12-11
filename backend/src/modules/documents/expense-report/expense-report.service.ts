import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { z } from 'zod';

import prisma from '@/prisma/prisma.service';
import { fromMinor, toMinor } from '@/utils/financial';
import { AttachmentsService } from '../attachments/attachments.service';
import { dateValueInRange } from '../date-params';
import { listExpenseCategories } from '../expense-categories/persistence';
import { resolveRecipientLanguage } from '../rendering/language/resolve-recipient-language';
import { renderPdf } from '../rendering/render-pdf';
import {
  ExpenseReportRow,
  renderExpenseReportHtml,
  renderReceiptDividerHtml,
  renderReceiptImageHtml,
} from './render-expense-report-html';

const MAX_EXPENSES = 200;
const MAX_RECEIPT_BYTES = 50 * 1024 * 1024;

const expenseDataSchema = z.object({
  date: z.string(),
  description: z.string(),
  currency: z.string(),
  amount: z.number(),
  category: z.string().nullish(),
  departure: z.string().nullish(),
  arrival: z.string().nullish(),
  route: z.string().nullish(),
  tripType: z.enum(['one-way', 'round-trip']).nullish(),
  notes: z.string().nullish(),
  attachment: z.unknown().optional(),
});

const attachmentSchema = z.object({ fileRef: z.string().min(1), mime: z.string().min(1) });
type ReceiptMime = 'application/pdf' | 'image/jpeg' | 'image/png';

export interface ExpenseReportQuery {
  claimant: string;
  dateFrom: string;
  dateTo: string;
  category?: string;
  generatedOn?: string;
}

function receiptError(row: number, id: string, reason: string): BadRequestException {
  return new BadRequestException(`Expense row ${row} (${id}): ${reason}.`);
}

async function appendPages(output: PDFDocument, source: PDFDocument): Promise<void> {
  const pages = await output.copyPages(source, source.getPageIndices());
  for (const page of pages) output.addPage(page);
}

async function loadReceiptPdf(bytes: Buffer, row: number, id: string): Promise<PDFDocument> {
  try {
    const pdf = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
    if (pdf.getPageCount() > 0) return pdf;
  } catch {
    throw receiptError(row, id, 'invalid PDF receipt');
  }
  throw receiptError(row, id, 'invalid PDF receipt (no pages)');
}

@Injectable()
export class ExpenseReportService {
  constructor(private readonly attachments: AttachmentsService) {}

  async generatePdf(companyId: string, query: ExpenseReportQuery): Promise<Buffer> {
    const { claimant, dateFrom, dateTo, category, generatedOn } = query;
    const from = Date.parse(dateFrom);
    const to = Date.parse(dateTo);
    const candidates = await prisma.documentInstance.findMany({
      where: {
        companyId,
        typeId: 'expense',
        data: { path: ['claimant'], equals: claimant },
        ...(category && { AND: { data: { path: ['category'], equals: category } } }),
      },
      select: { id: true, data: true },
      orderBy: { id: 'asc' },
    });
    const expenses = candidates
      .flatMap(({ id, data }) => {
        if (
          data === null ||
          typeof data !== 'object' ||
          Array.isArray(data) ||
          !dateValueInRange(data.date, from, to)
        ) {
          return [];
        }
        const parsed = expenseDataSchema.safeParse(data);
        if (!parsed.success) throw new BadRequestException(`Expense ${id} contains invalid report data.`);
        return [{ id, data: parsed.data, timestamp: Date.parse(parsed.data.date) }];
      })
      .sort((a, b) => a.timestamp - b.timestamp);

    if (expenses.length === 0) throw new BadRequestException('No expenses match the selected filters.');
    if (expenses.length > MAX_EXPENSES) {
      throw new BadRequestException(
        `A report can include at most ${MAX_EXPENSES} expenses. Select a narrower period.`,
      );
    }

    const [company, user, categories] = await Promise.all([
      prisma.company.findUnique({ where: { id: companyId }, select: { name: true, language: true } }),
      prisma.user.findUnique({ where: { id: claimant }, select: { firstname: true, lastname: true } }),
      listExpenseCategories(companyId, { includeArchived: true }),
    ]);
    if (!company) throw new NotFoundException('Company not found.');
    const language = resolveRecipientLanguage(undefined, company.language);
    const nameParts =
      language === 'ja' ? [user?.lastname, user?.firstname] : [user?.firstname, user?.lastname];
    const name = nameParts
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(' ');
    const categoryLabels = new Map(categories.map(({ key, label }) => [key, label]));
    const totalsMinor = new Map<string, number>();
    const rows: ExpenseReportRow[] = [];
    const receipts: { row: ExpenseReportRow; id: string; bytes: Buffer; mime: ReceiptMime }[] = [];
    let totalReceiptBytes = 0;

    for (const [index, { id, data }] of expenses.entries()) {
      const number = index + 1;
      const { amount, currency, attachment, ...details } = data;
      const minor = toMinor(amount, currency);
      totalsMinor.set(currency, (totalsMinor.get(currency) ?? 0) + minor);
      const categoryKey = details.category ?? '';
      const row: ExpenseReportRow = {
        ...details,
        number,
        date: new Date(details.date).toISOString().slice(0, 10),
        category: categoryLabels.get(categoryKey) ?? categoryKey,
        amount: fromMinor(minor, currency),
        currency,
        hasReceipt: attachment != null,
      };
      rows.push(row);

      if (attachment == null) continue;
      const parsed = attachmentSchema.safeParse(attachment);
      if (!parsed.success) throw receiptError(number, id, 'invalid receipt reference');
      const { fileRef, mime } = parsed.data;
      if (mime !== 'application/pdf' && mime !== 'image/jpeg' && mime !== 'image/png') {
        throw receiptError(number, id, `unsupported receipt type (${mime})`);
      }
      let bytes: Buffer;
      try {
        ({ bytes } = await this.attachments.download(companyId, fileRef, mime));
      } catch {
        throw receiptError(number, id, 'could not read receipt');
      }
      totalReceiptBytes += bytes.length;
      if (totalReceiptBytes > MAX_RECEIPT_BYTES) {
        throw new BadRequestException('Receipts exceed the 50 MiB limit. Select a narrower period.');
      }
      receipts.push({ row, id, bytes, mime });
    }

    const totals = Array.from(totalsMinor, ([currency, minor]) => ({
      currency,
      amount: fromMinor(minor, currency),
    }));
    const report = await PDFDocument.load(
      await renderPdf(
        renderExpenseReportHtml(
          {
            company: company.name,
            claimant: name || claimant,
            dateFrom,
            dateTo,
            generatedOn: generatedOn ?? new Date().toISOString().slice(0, 10),
            generatedOnIsUtc: generatedOn === undefined,
            rows,
            totals,
          },
          language,
        ),
      ),
    );

    for (const { row, id, bytes, mime } of receipts) {
      await appendPages(
        report,
        await PDFDocument.load(await renderPdf(renderReceiptDividerHtml(row, language))),
      );
      if (mime === 'application/pdf') {
        const receipt = await loadReceiptPdf(bytes, row.number, id);
        try {
          await appendPages(report, receipt);
        } catch {
          throw receiptError(row.number, id, 'invalid PDF receipt');
        }
        continue;
      }
      const image = await PDFDocument.load(await renderPdf(renderReceiptImageHtml(bytes, mime)));
      const [page] = image.getPages();
      const objects = page?.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
      // Chromium omits a background image it cannot decode.
      if (image.getPageCount() !== 1 || !objects?.keys().length) {
        throw receiptError(row.number, id, 'could not read receipt image');
      }
      await appendPages(report, image);
    }
    return Buffer.from(await report.save());
  }
}
