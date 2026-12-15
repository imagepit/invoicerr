import { Logger } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';
import { DocumentArchiveKind } from '../../../../prisma/generated/prisma/client';
import { readInboundFile } from '../received-invoices/storage';
import { hashDocumentData } from './document-data-hash';
import { computeContentHash } from './hashing';
import {
  ArchiveIndexSnapshot,
  archiveRetentionFields,
  parseArchiveDate,
  storeArchiveArtifacts,
} from './persistence';

type InboundDocument = {
  id: string;
  typeId: string;
  data: unknown;
};

const logger = new Logger('InboundOriginalArchive');

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

/** Preserves the uploaded bytes and the searchable index from this particular save. */
export async function createInboundOriginalArchive(
  companyId: string,
  document: InboundDocument,
): Promise<void> {
  const { id: documentId, typeId, data: rawData } = document;
  const data = (rawData ?? {}) as Record<string, unknown>;
  if (typeId !== 'received-invoice' && typeId !== 'expense') return;

  const received = typeId === 'received-invoice';
  const attachment = data.attachment as Record<string, unknown> | null | undefined;
  const fileRef = nonEmptyString(received ? data.fileRef : attachment?.fileRef);
  if (!fileRef) return;

  try {
    const mime = nonEmptyString(received ? data.fileMime : attachment?.mime) ?? 'application/octet-stream';
    const bytes = await readInboundFile(companyId, fileRef, mime);
    if (!bytes) return;

    const amount = received ? data.grossAmount : data.amount;
    const indexSnapshot: ArchiveIndexSnapshot = {
      transactionDate: nonEmptyString(received ? data.issueDate : data.date),
      amount: typeof amount === 'number' && Number.isFinite(amount) ? amount : null,
      currency: nonEmptyString(data.currency),
      counterparty: nonEmptyString(received ? data.supplier : data.description),
      fileName: nonEmptyString(received ? data.fileName : attachment?.fileName),
    };
    const artifacts = [{ role: 'inbound-original', mime, bytes }];
    const inboundKey = `${documentId}|${computeContentHash(artifacts)}|${hashDocumentData(indexSnapshot)}`;
    const existing = await prisma.documentArchive.findUnique({ where: { inboundKey }, select: { id: true } });
    if (existing) return;

    const archivedAt = new Date();
    const retention = await archiveRetentionFields(
      companyId,
      archivedAt,
      parseArchiveDate(indexSnapshot.transactionDate),
    );
    const stored = await storeArchiveArtifacts(documentId, artifacts);
    await prisma.documentArchive.createMany({
      data: {
        companyId,
        documentId,
        sourceDocumentId: documentId,
        sourceTypeId: typeId,
        kind: DocumentArchiveKind.INBOUND_ORIGINAL,
        inboundKey,
        indexSnapshot: { ...indexSnapshot },
        archivedAt,
        ...retention,
        ...stored,
      },
      skipDuplicates: true,
    });
  } catch (error) {
    logger.warn(
      `Could not archive the original of ${typeId}/${documentId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
