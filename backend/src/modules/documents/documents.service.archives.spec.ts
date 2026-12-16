import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';

import { ActionExtensionRegistry } from './actions/action-extensions';
import { ActionRegistry } from './actions/action-registry';
import { searchArchives, exportArchives } from './archive/archive-search';
import { createIssuedSnapshotArchive } from './archive/issued-snapshot';
import {
  findArchivedPdfArtifact,
  findCompanyArchive,
  listCompanyArchives,
  verifyArchive,
} from './archive/persistence';
import { readArchivedArtifact } from './archive/storage';
import { ContributionRegistry } from './contributions/contribution-registry';
import { buildExpenseDescriptor } from './descriptors/expense.descriptor';
import { FieldKindRegistry } from './descriptors/field-kinds';
import { buildInvoiceDescriptor } from './descriptors/invoice.descriptor';
import { DocumentTypeRegistry } from './descriptors/type-registry';
import { DocumentsService } from './documents.service';
import { findOwnedDocument } from './persistence';
import { EntityReferenceRegistry } from './references/reference-registry';
import { TransportRegistry } from './transports/transport-registry';

vi.mock('./archive/issued-snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./archive/issued-snapshot')>()),
  createIssuedSnapshotArchive: vi.fn(),
}));
vi.mock('./archive/persistence');
vi.mock('./archive/archive-search', async (original) => ({
  ...(await original<typeof import('./archive/archive-search')>()),
  searchArchives: vi.fn(),
  exportArchives: vi.fn(),
}));
vi.mock('./archive/storage');
vi.mock('./persistence');

const registry = new DocumentTypeRegistry();
registry.register(buildInvoiceDescriptor());
registry.register(buildExpenseDescriptor());
const service = new DocumentsService(
  registry,
  new FieldKindRegistry(),
  new ActionRegistry(),
  new ActionExtensionRegistry(),
  new EntityReferenceRegistry(),
  new TransportRegistry(),
  new ContributionRegistry(),
);
const archive: Awaited<ReturnType<typeof findCompanyArchive>> = {
  id: 'a',
  companyId: 'c',
  documentId: null,
  sourceDocumentId: 'expense-deleted',
  sourceTypeId: 'expense',
  kind: 'INBOUND_ORIGINAL',
  indexSnapshot: {
    fileName: '領収書.jpg',
    transactionDate: '2026-04-01',
    amount: 100,
    currency: 'JPY',
    counterparty: 'Sample Shop',
  },
  uri: 'file:///archive',
  contentHash: 'hash',
  artifacts: [{ role: 'inbound-original', mime: 'image/jpeg', sha256: 'hash', byteLength: 1 }],
  parentArchiveId: null,
  archivedAt: new Date(),
  retentionUntil: null,
  retentionBasis: null,
  retentionCalcVersion: 1,
  retentionBasisMessage: null,
};

beforeEach(() => vi.resetAllMocks());

it('backfills a numbered invoice PDF on download when neither archive kind exists', async () => {
  const bytes = Buffer.from('snapshot pdf');
  vi.mocked(findOwnedDocument).mockResolvedValue({
    id: 'i',
    typeId: 'invoice',
    number: 7,
    status: 'validated',
    data: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  vi.mocked(findArchivedPdfArtifact).mockResolvedValue(null);
  vi.mocked(createIssuedSnapshotArchive).mockResolvedValue(bytes);
  await expect(service.renderInstancePdf('c', 'invoice', 'i')).resolves.toEqual(bytes);
  expect(createIssuedSnapshotArchive).toHaveBeenCalledWith(
    expect.objectContaining({
      companyId: 'c',
      typeId: 'invoice',
      documentId: 'i',
      onlyWithoutDelivery: true,
    }),
  );
});

it('restricts both search and ZIP before querying originals', () => {
  service.searchArchives('c', {}, ['expenses:read']);
  service.exportArchives('c', {}, ['expenses:read']);
  for (const fn of [searchArchives, exportArchives]) expect(fn).toHaveBeenCalledWith('c', {}, ['expense']);
  expect(() => service.searchArchives('c', { typeId: 'invoice' }, ['expenses:read'])).toThrow(
    ForbiddenException,
  );
  expect(() => service.exportArchives('c', { typeId: 'invoice' }, ['expenses:read'])).toThrow(
    ForbiddenException,
  );
});

it('limits the company list to authorized source types before pagination', async () => {
  vi.mocked(listCompanyArchives).mockResolvedValue([]);
  await service.listCompanyArchives('c', { offset: 1 }, ['expenses:read']);
  expect(listCompanyArchives).toHaveBeenCalledWith('c', { allowedTypeIds: ['expense'], offset: 1 });
  expect(() => service.listCompanyArchives('c', { typeId: 'invoice' }, ['expenses:read'])).toThrow(
    ForbiddenException,
  );
});

it('downloads and verifies the original of a deleted document using its archived source type', async () => {
  vi.mocked(findCompanyArchive).mockResolvedValue(archive);
  const bytes = Buffer.from('a');
  vi.mocked(readArchivedArtifact).mockResolvedValue(bytes);
  vi.mocked(verifyArchive).mockResolvedValue({ status: 'intact' });

  await expect(service.downloadCompanyArchiveOriginal('c', 'a', ['expenses:read'])).resolves.toEqual({
    bytes,
    filename: '領収書.jpg',
    mime: 'image/jpeg',
  });
  await expect(service.verifyCompanyArchive('c', 'a', ['expenses:read'])).resolves.toEqual({
    status: 'intact',
  });
  await expect(service.downloadCompanyArchiveOriginal('c', 'a', ['invoices:read'])).rejects.toBeInstanceOf(
    ForbiddenException,
  );
  await expect(service.verifyCompanyArchive('c', 'a', ['invoices:read'])).rejects.toBeInstanceOf(
    ForbiddenException,
  );
  expect(readArchivedArtifact).toHaveBeenCalledTimes(1);
  expect(verifyArchive).toHaveBeenCalledTimes(1);
});

it('propagates a company-scoped 404 before exposing archive metadata or a type-scope denial', async () => {
  vi.mocked(findCompanyArchive).mockRejectedValue(new NotFoundException());
  await expect(
    service.downloadCompanyArchiveOriginal('elsewhere', 'a', ['invoices:read']),
  ).rejects.toBeInstanceOf(NotFoundException);
  await expect(service.verifyCompanyArchive('elsewhere', 'a', ['invoices:read'])).rejects.toBeInstanceOf(
    NotFoundException,
  );
  expect(findCompanyArchive).toHaveBeenCalledWith('elsewhere', 'a');
  expect(readArchivedArtifact).not.toHaveBeenCalled();
  expect(verifyArchive).not.toHaveBeenCalled();
});

it('permits company sessions to read archives with no known type and refuses API keys for them', async () => {
  vi.mocked(findCompanyArchive).mockResolvedValue({
    ...archive,
    sourceTypeId: null,
    sourceDocumentId: null,
    indexSnapshot: null,
  });
  const bytes = Buffer.from('a');
  vi.mocked(readArchivedArtifact).mockResolvedValue(bytes);
  vi.mocked(verifyArchive).mockResolvedValue({ status: 'intact' });

  await expect(service.downloadCompanyArchiveOriginal('c', 'a', ['expenses:read'])).rejects.toBeInstanceOf(
    ForbiddenException,
  );
  await expect(service.verifyCompanyArchive('c', 'a', ['expenses:read'])).rejects.toBeInstanceOf(
    ForbiddenException,
  );
  await expect(service.downloadCompanyArchiveOriginal('c', 'a', null)).resolves.toEqual({
    bytes,
    filename: 'a.jpg',
    mime: 'image/jpeg',
  });
  await expect(service.verifyCompanyArchive('c', 'a', null)).resolves.toEqual({ status: 'intact' });
  expect(readArchivedArtifact).toHaveBeenCalledOnce();
  expect(verifyArchive).toHaveBeenCalledOnce();
});
