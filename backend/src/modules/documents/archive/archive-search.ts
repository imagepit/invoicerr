import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import JSZip = require('jszip');
import prisma from '@/prisma/prisma.service';
import { Prisma } from '../../../../prisma/generated/prisma/client';
import { extensionForOriginalMime } from '../attachments/content-disposition';
import type { ArchiveIndexSnapshot, StoredArtifactMeta } from './persistence';
import { readArchivedArtifact } from './storage';

export const searchTypes = ['invoice', 'received-invoice', 'expense'] as const;
const date = z.iso.date().refine((value) => !value.startsWith('0000'));
const amount = z
  .string()
  .regex(/^-?\d{1,16}(?:\.\d{1,4})?$/)
  .transform((value) => new Prisma.Decimal(value));
const query = z
  .object({
    typeId: z.enum(searchTypes).optional(),
    dateFrom: date.optional(),
    dateTo: date.optional(),
    amountMin: amount.optional(),
    amountMax: amount.optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    counterparty: z.string().trim().max(500).optional(),
    page: z
      .string()
      .regex(/^[1-9]\d{0,7}$/)
      .transform(Number)
      .pipe(z.number().max(21474836))
      .optional(),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo)
  .refine((q) => !(q.amountMin || q.amountMax) || !!q.currency)
  .refine((q) => !q.amountMin || !q.amountMax || q.amountMin.lte(q.amountMax));

export type ArchiveQuery = z.output<typeof query>;
export function parseArchiveQuery(raw: unknown): ArchiveQuery {
  const parsed = query.safeParse(raw);
  if (!parsed.success)
    throw new BadRequestException('Invalid archive search. Check the dates, amount range and currency.');
  return parsed.data;
}

function selection(companyId: string, q: ArchiveQuery, allowed: readonly string[]) {
  const types = searchTypes.filter((id) => allowed.includes(id) && (!q.typeId || id === q.typeId));
  // Keep each source type paired with its own original kinds, even on legacy rows.
  const sources: Prisma.DocumentArchiveWhereInput[] = types.map((typeId) => ({
    kind:
      typeId === 'invoice' ? { in: ['DELIVERY', 'ISSUED_SNAPSHOT', 'IMPORT_ORIGINAL'] } : 'INBOUND_ORIGINAL',
    OR: [{ sourceTypeId: typeId }, { sourceTypeId: null, document: { is: { companyId, typeId } } }],
  }));
  const name = q.counterparty
    ? { contains: q.counterparty.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
    : null;
  const where: Prisma.DocumentArchiveWhereInput = {
    companyId,
    OR: sources,
    indexTransactionDate: {
      gte: q.dateFrom ? new Date(q.dateFrom) : undefined,
      lte: q.dateTo ? new Date(q.dateTo) : undefined,
    },
    indexAmount: { gte: q.amountMin, lte: q.amountMax },
    indexCurrency: q.currency,
    AND: name ? { OR: [{ indexCounterparty: name }, { indexCounterpartyAlias: name }] } : undefined,
  };
  return {
    where,
    orderBy: [
      { indexTransactionDate: { sort: 'desc', nulls: 'last' } },
      { archivedAt: 'desc' },
      { id: 'desc' },
    ],
    select: {
      id: true,
      documentId: true,
      sourceTypeId: true,
      document: { select: { typeId: true } },
      kind: true,
      indexTransactionDate: true,
      indexAmount: true,
      indexCurrency: true,
      indexCounterparty: true,
      indexCounterpartyAlias: true,
      indexDocumentNumber: true,
      archivedAt: true,
      artifacts: true,
      indexSnapshot: true,
      uri: true,
    },
  } satisfies Prisma.DocumentArchiveFindManyArgs;
}

type Row = Prisma.DocumentArchiveGetPayload<ReturnType<typeof selection>>;
function artifacts(row: Row) {
  return row.artifacts as unknown as StoredArtifactMeta[];
}

function summary(row: Row) {
  const original = (row.indexSnapshot as ArchiveIndexSnapshot | null)?.fileName;
  const fileNames = artifacts(row).map((file, i) => {
    const name =
      i === 0 && typeof original === 'string' ? original.replaceAll('/', '').replaceAll('\\', '').trim() : '';
    return name || `${file.role}.${extensionForOriginalMime(file.mime)}`;
  });
  return {
    id: row.id,
    typeId: row.sourceTypeId ?? row.document?.typeId,
    kind: row.kind,
    transactionDate: row.indexTransactionDate?.toISOString().slice(0, 10) ?? null,
    amount: row.indexAmount?.toFixed() ?? null,
    currency: row.indexCurrency,
    counterparty: row.indexCounterparty,
    alias: row.indexCounterpartyAlias,
    documentNumber: row.indexDocumentNumber,
    archivedAt: row.archivedAt.toISOString(),
    deleted: row.documentId === null,
    fileNames,
  };
}

const PAGE_SIZE = 100;
export async function searchArchives(companyId: string, q: ArchiveQuery, allowed: readonly string[]) {
  const args = selection(companyId, q, allowed);
  const page = q.page ?? 1;
  const [rows, total] = await prisma.$transaction(
    [
      prisma.documentArchive.findMany({ ...args, take: PAGE_SIZE, skip: (page - 1) * PAGE_SIZE }),
      prisma.documentArchive.count({ where: args.where }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  return { items: rows.map(summary), total, page, pageSize: PAGE_SIZE };
}

function csvLine(values: (string | null | undefined)[]) {
  return `${values
    .map((value) => {
      const cell = value ?? '';
      const prefix = /^\s*[=+@-]/.test(cell) ? "'" : '';
      return `"${prefix}${cell.replaceAll('"', '""')}"`;
    })
    .join(',')}\r\n`;
}

const MAX_ROWS = 500;
const MAX_BYTES = 200_000_000;
export async function exportArchives(companyId: string, q: ArchiveQuery, allowed: readonly string[]) {
  const rows = await prisma.documentArchive.findMany({
    ...selection(companyId, q, allowed),
    take: MAX_ROWS + 1,
  });
  const length = rows.flatMap(artifacts).reduce((sum, file) => sum + file.byteLength, 0);
  if (rows.length > MAX_ROWS || !Number.isSafeInteger(length) || length > MAX_BYTES) {
    throw new BadRequestException('Narrow your search to 500 archives and 200 MB or less.');
  }
  const zip = new JSZip();
  let csv =
    '\uFEFF' +
    csvLine([
      '取引日',
      '金額',
      '通貨',
      '取引先',
      '別名',
      '類型',
      '原本の種類',
      '文書番号',
      'ZIP内のファイル名',
      '保存日時',
      '文書の有無',
    ]);
  for (const row of rows) {
    const item = summary(row);
    for (const [i, file] of artifacts(row).entries()) {
      const filename = `${row.id}_${item.fileNames[i]}`;
      const bytes = await readArchivedArtifact(row.uri, file.role, file.mime).catch(() => null);
      if (bytes) zip.file(filename, bytes);
      csv += csvLine([
        item.transactionDate,
        item.amount,
        item.currency,
        item.counterparty,
        item.alias,
        item.typeId,
        item.kind,
        item.documentNumber,
        bytes ? filename : `読込失敗（原本が見つからないか読み取れません） ${filename}`,
        item.archivedAt,
        item.deleted ? 'なし' : 'あり',
      ]);
    }
  }
  zip.file('index.csv', csv);
  return zip.generateNodeStream({ streamFiles: true });
}
