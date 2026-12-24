import { vi } from 'vitest';

import prisma from '@/prisma/prisma.service';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { DocumentInstanceResult } from '../descriptors/types';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { renderDocumentInstance } from '../rendering/render-instance-pdf';
import { signRenderedPdfIfConfigured } from '../signing/sign-instance-pdf';
import { hashDocumentData } from './document-data-hash';
import { createIssuedSnapshotArchive, renderSignedInstancePdf } from './issued-snapshot';
import { archiveRetentionFields, storeArchiveArtifacts } from './persistence';

vi.mock('@/prisma/prisma.service', () => {
  const db = {
    documentArchive: { findFirst: vi.fn(), create: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'i' }]),
    $transaction: (run: (tx: unknown) => unknown) => run(db),
  };
  return { default: db };
});
vi.mock('../rendering/render-instance-pdf');
vi.mock('../signing/sign-instance-pdf');
vi.mock('./persistence');

const instance: DocumentInstanceResult = {
  id: 'i',
  number: 42,
  displayNumber: 'INV-42',
  typeId: 'invoice',
  status: 'validated',
  createdAt: new Date(),
  updatedAt: new Date(),
  data: { issueDate: '2026-07-01' },
};
const source = { companyId: 'c', typeId: 'invoice', documentId: 'i', instance };

beforeEach(() => vi.clearAllMocks());

it('stores the signed bytes produced by the same on-demand renderer and hashes its document data', async () => {
  const plain = Buffer.from('%PDF-1.7 unsigned');
  const signed = Buffer.from('%PDF-1.7 signed');
  const credentials = { resolve: vi.fn() };
  vi.mocked(renderDocumentInstance).mockResolvedValue({ pdf: plain } as Awaited<
    ReturnType<typeof renderDocumentInstance>
  >);
  vi.mocked(signRenderedPdfIfConfigured).mockResolvedValue(signed);
  vi.mocked(archiveRetentionFields).mockResolvedValue({
    retentionUntil: null,
    retentionBasis: 'fixture',
    retentionBasisMessage: {},
    retentionCalcVersion: 1,
  });
  vi.mocked(storeArchiveArtifacts).mockResolvedValue({
    uri: 'file:///archive',
    contentHash: 'pdf-hash',
    artifacts: [],
  });
  const descriptor = buildInvoiceDescriptor();
  const deps = { referenceRegistry: new EntityReferenceRegistry() };
  const render = (document: DocumentInstanceResult) =>
    renderSignedInstancePdf(deps, credentials, 'c', descriptor, document);

  await expect(createIssuedSnapshotArchive({ ...source, render })).resolves.toEqual(signed);
  expect(renderDocumentInstance).toHaveBeenCalledWith(deps, 'c', descriptor, instance, 'on-demand');
  expect(signRenderedPdfIfConfigured).toHaveBeenCalledWith(credentials, 'c', plain);
  expect(storeArchiveArtifacts).toHaveBeenCalledWith('i', [
    { role: 'pdf', mime: 'application/pdf', bytes: signed },
  ]);
  expect(prisma.documentArchive.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      companyId: 'c',
      documentId: 'i',
      sourceDocumentId: 'i',
      sourceTypeId: 'invoice',
      kind: 'ISSUED_SNAPSHOT',
      indexTransactionDate: new Date('2026-07-01'),
      indexDocumentNumber: 'INV-42',
      documentDataHash: hashDocumentData(instance.data),
    }),
  });
});

it('leaves an existing snapshot untouched on resend', async () => {
  vi.mocked(prisma.documentArchive.findFirst).mockResolvedValueOnce({ uri: 'file:///first' } as never);
  const render = vi.fn();
  await expect(createIssuedSnapshotArchive({ ...source, render })).resolves.toBeNull();
  expect(render).not.toHaveBeenCalled();
  expect(prisma.documentArchive.create).not.toHaveBeenCalled();
});

it('logs a failed render and leaves issuance able to continue', async () => {
  const render = vi.fn().mockRejectedValue(new Error('renderer unavailable'));
  await expect(createIssuedSnapshotArchive({ ...source, render })).resolves.toBeNull();
  expect(render).toHaveBeenCalledOnce();
  expect(prisma.documentArchive.create).not.toHaveBeenCalled();
});

it('does not render a snapshot for a quote or an unnumbered invoice', async () => {
  const render = vi.fn();
  await createIssuedSnapshotArchive({ ...source, typeId: 'quote', render });
  await createIssuedSnapshotArchive({ ...source, instance: { ...instance, number: null }, render });
  expect(render).not.toHaveBeenCalled();
  expect(prisma.documentArchive.findFirst).not.toHaveBeenCalled();
});
