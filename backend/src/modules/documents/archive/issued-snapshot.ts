import { Logger } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';
import { DocumentArchiveKind } from '../../../../prisma/generated/prisma/client';
import { DocumentInstanceResult } from '../actions/action-registry';
import { DocumentTypeDescriptor } from '../descriptors/types';
import { findOwnedDocument } from '../persistence';
import { renderDocumentInstance } from '../rendering/render-instance-pdf';
import { signRenderedPdfIfConfigured } from '../signing/sign-instance-pdf';
import { hashDocumentData } from './document-data-hash';
import { archiveRetentionFields, parseArchiveDate, storeArchiveArtifacts } from './persistence';
import { captureIndex } from './search-index';
import { readArchivedArtifact } from './storage';

const logger = new Logger('IssuedSnapshotArchive');
const PDF_MIME = 'application/pdf';

export type EnsureIssuedSnapshot = (companyId: string, typeId: string, documentId: string) => Promise<void>;

export function isIssuedSnapshotType(typeId: string): boolean {
  return typeId === 'invoice' || typeId === 'credit-note';
}

export async function renderSignedInstancePdf(
  deps: Parameters<typeof renderDocumentInstance>[0],
  signingCertificates: Parameters<typeof signRenderedPdfIfConfigured>[0],
  companyId: string,
  descriptor: DocumentTypeDescriptor,
  instance: DocumentInstanceResult,
): Promise<Buffer> {
  const { pdf } = await renderDocumentInstance(deps, companyId, descriptor, instance, 'on-demand');
  return signRenderedPdfIfConfigured(signingCertificates, companyId, pdf);
}

/** Stores the first successfully rendered snapshot. A failed attempt leaves issuance retryable. */
export async function createIssuedSnapshotArchive(input: {
  companyId: string;
  typeId: string;
  documentId: string;
  instance?: DocumentInstanceResult;
  render: (instance: DocumentInstanceResult) => Promise<Buffer>;
  onlyWithoutDelivery?: boolean;
  isServable?: (archivedDataHash: string | null) => boolean;
}): Promise<Buffer | null> {
  const { companyId, typeId, documentId, render, onlyWithoutDelivery } = input;
  if (!isIssuedSnapshotType(typeId)) return null;

  try {
    const instance = input.instance ?? (await findOwnedDocument(companyId, typeId, documentId));
    if (instance.number == null) return null;

    const scope = { companyId, documentId };
    const snapshotWhere = { ...scope, kind: DocumentArchiveKind.ISSUED_SNAPSHOT };
    const latestSnapshot = {
      where: snapshotWhere,
      orderBy: { archivedAt: 'desc' as const },
      select: { uri: true, documentDataHash: true },
    };
    const deliveryWhere = { ...scope, kind: DocumentArchiveKind.DELIVERY };
    const readSnapshot = (snapshot: { uri: string; documentDataHash: string | null }) =>
      input.isServable?.(snapshot.documentDataHash)
        ? readArchivedArtifact(snapshot.uri, 'pdf', PDF_MIME)
        : null;
    if (onlyWithoutDelivery && (await prisma.documentArchive.count({ where: deliveryWhere }))) return null;
    const existing = await prisma.documentArchive.findFirst(latestSnapshot);
    if (existing) return await readSnapshot(existing);

    const bytes = await render(instance);
    const archivedAt = new Date();
    const issueDate = parseArchiveDate((instance.data as Record<string, unknown> | null)?.issueDate);
    const retention = await archiveRetentionFields(companyId, archivedAt, issueDate);
    const index = typeId === 'invoice' ? await captureIndex(companyId, typeId, instance) : {};
    const winner = await prisma.$transaction(async (tx) => {
      // Serialize writers across API and queue processes while leaving rendering outside the lock.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "DocumentInstance" WHERE id = ${documentId} AND "companyId" = ${companyId} FOR UPDATE
      `;
      if (!locked.length) return null;
      const existing = await tx.documentArchive.findFirst(latestSnapshot);
      if (existing) return existing;
      if (onlyWithoutDelivery && (await tx.documentArchive.count({ where: deliveryWhere }))) return null;

      const stored = await storeArchiveArtifacts(documentId, [{ role: 'pdf', mime: PDF_MIME, bytes }]);
      await tx.documentArchive.create({
        data: {
          ...scope,
          ...index,
          sourceDocumentId: documentId,
          sourceTypeId: typeId,
          kind: DocumentArchiveKind.ISSUED_SNAPSHOT,
          documentDataHash: hashDocumentData(instance.data),
          archivedAt,
          ...retention,
          ...stored,
        },
      });
      return bytes;
    });

    return Buffer.isBuffer(winner) || !winner ? winner : await readSnapshot(winner);
  } catch (error) {
    logger.warn(
      `Could not archive the PDF of ${typeId}/${documentId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}
