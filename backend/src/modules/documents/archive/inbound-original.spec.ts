import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import prisma from '@/prisma/prisma.service';
import { ActionRegistry } from '../actions/action-registry';
import { registerExpenseActions } from '../actions/expense-actions';
import { persistInboundFile } from '../received-invoices/storage';
import { computeArtifactHash } from './hashing';
import { createInboundOriginalArchive } from './inbound-original';
import {
  findCompanyArchive,
  listCompanyArchives,
  listDocumentArchives,
  storeArchiveArtifacts,
  verifyArchive,
} from './persistence';
import { computeRetention } from './retention/compute-retention';
import { defaultRetentionCatalog } from './retention/registry';

describe('createInboundOriginalArchive', () => {
  let companyId: string;
  let directory: string;

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'inbound-original-'));
    vi.stubEnv('DOCUMENTS_ARCHIVE_DIR', join(directory, 'archive'));
    vi.stubEnv('DOCUMENTS_INBOUND_DIR', join(directory, 'inbound'));
    const company = await prisma.company.create({
      data: {
        name: 'Sample Archive KK',
        country: 'Japan',
        countryCode: 'JP',
        currency: 'JPY',
        foundedAt: new Date(0),
        address: 'Example Street',
        postalCode: '000-0000',
        city: 'Tokyo',
        phone: '0000',
        email: 'archive@example.invalid',
      },
    });
    companyId = company.id;
  });

  afterAll(async () => {
    if (companyId) await prisma.documentChangeLog.deleteMany({ where: { companyId } });
    if (companyId) await prisma.company.delete({ where: { id: companyId } });
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  });

  async function upload(text: string) {
    const bytes = Buffer.from(text);
    const fileRef = computeArtifactHash(bytes);
    await persistInboundFile(companyId, fileRef, 'application/pdf', bytes);
    return fileRef;
  }

  it('reads archives written without source columns during a rolling deployment', async () => {
    const document = await prisma.documentInstance.create({
      data: { companyId, typeId: 'invoice', data: {} },
    });
    const artifacts = await storeArchiveArtifacts(document.id, [
      { role: 'pdf', mime: 'application/pdf', bytes: Buffer.from('legacy PDF') },
    ]);
    const record = await prisma.documentArchive.create({
      data: { companyId, documentId: document.id, ...artifacts },
    });
    expect(record).toMatchObject({ sourceDocumentId: null, sourceTypeId: null });
    const resolved = { id: record.id, sourceDocumentId: document.id, sourceTypeId: 'invoice' };
    expect(await listCompanyArchives(companyId, { typeId: 'invoice' })).toMatchObject([resolved]);
    expect(await listCompanyArchives(companyId, { allowedTypeIds: ['invoice'] })).toMatchObject([resolved]);
    expect(await listCompanyArchives(companyId, { allowedTypeIds: ['expense'] })).toEqual([]);
    expect(await listDocumentArchives(companyId, document.id)).toMatchObject([resolved]);
    const archive = await findCompanyArchive(companyId, record.id);
    expect(archive).toMatchObject(resolved);
    await expect(verifyArchive(archive)).resolves.toEqual({ status: 'intact' });

    await prisma.documentInstance.delete({ where: { id: document.id } });
    expect(await listCompanyArchives(companyId, { allowedTypeIds: ['invoice'] })).toEqual([]);
    expect(await findCompanyArchive(companyId, record.id)).toMatchObject({
      documentId: null,
      sourceDocumentId: null,
      sourceTypeId: null,
    });
  });

  it('deduplicates concurrent saves and keeps prior files and indexes after replacement and amount edits', async () => {
    const data = {
      issueDate: '2026-06-20',
      grossAmount: 1200,
      currency: 'JPY',
      supplier: 'Sample Supplier GK',
      fileRef: await upload('original bytes'),
      fileMime: 'application/pdf',
      fileName: 'receipt.pdf',
    };
    const document = await prisma.documentInstance.create({
      data: { companyId, typeId: 'received-invoice', data },
    });
    const where = { companyId, sourceDocumentId: document.id };
    await Promise.all([
      createInboundOriginalArchive(companyId, document),
      createInboundOriginalArchive(companyId, document),
    ]);
    expect(await prisma.documentArchive.count({ where })).toBe(1);

    const replacement = { ...data, fileRef: await upload('replacement bytes') };
    await createInboundOriginalArchive(companyId, { ...document, data: replacement });
    await createInboundOriginalArchive(companyId, {
      ...document,
      data: { ...replacement, grossAmount: 1500 },
    });
    const rows = await prisma.documentArchive.findMany({ where });
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.indexSnapshot)).toEqual(
      expect.arrayContaining([
        {
          amount: 1200,
          transactionDate: data.issueDate,
          currency: 'JPY',
          counterparty: data.supplier,
          fileName: data.fileName,
        },
        {
          amount: 1500,
          transactionDate: data.issueDate,
          currency: 'JPY',
          counterparty: data.supplier,
          fileName: data.fileName,
        },
      ]),
    );
    expect(new Set(rows.map((row) => row.contentHash)).size).toBe(2);
    for (const row of rows) {
      const expected = computeRetention(
        defaultRetentionCatalog.fileFor('JP'),
        row.archivedAt,
        new Date(data.issueDate),
      );
      expect(row).toMatchObject({
        retentionUntil: expected.retentionUntil,
        retentionBasis: expected.retentionBasis,
        retentionBasisMessage: expected.retentionBasisMessage,
      });
    }

    await prisma.documentInstance.delete({ where: { id: document.id } });
    for (const row of rows) {
      const archive = await findCompanyArchive(companyId, row.id);
      expect(archive).toMatchObject({
        documentId: null,
        sourceDocumentId: document.id,
        indexSnapshot: row.indexSnapshot,
      });
      await expect(verifyArchive(archive)).resolves.toEqual({ status: 'intact' });
    }
  });

  it('stores a null transaction date and retention deadline when the supplier invoice has no issue date', async () => {
    const data = { fileRef: await upload('undated invoice'), fileMime: 'application/pdf' };
    const document = await prisma.documentInstance.create({
      data: { companyId, typeId: 'received-invoice', data },
    });
    await createInboundOriginalArchive(companyId, document);
    expect(await prisma.documentArchive.findFirst({ where: { documentId: document.id } })).toMatchObject({
      retentionUntil: null,
      indexTransactionDate: null,
      indexCounterparty: null,
      indexSnapshot: {},
    });
  });

  it('splits expense records by payee without indexing the description', async () => {
    const data = {
      description: 'Travel',
      attachment: { fileRef: await upload('trip'), mime: 'application/pdf' },
    };
    const doc = await prisma.documentInstance.create({ data: { companyId, typeId: 'expense', data } });
    await createInboundOriginalArchive(companyId, doc);
    for (const payee of ['Rail', 'Rail', 'Bus']) {
      await createInboundOriginalArchive(companyId, { ...doc, data: { ...data, payee } });
    }
    const rows = await prisma.documentArchive.findMany({ where: { companyId, documentId: doc.id } });
    expect(rows.map((row) => row.indexCounterparty).sort()).toEqual(['Bus', 'Rail', null]);
    expect(rows.find((row) => !row.indexCounterparty)?.indexSnapshot).toEqual({});
  });

  it('skips an absent attachment and a file reference whose bytes are missing', async () => {
    const document = await prisma.documentInstance.create({
      data: { companyId, typeId: 'expense', data: {} },
    });
    await createInboundOriginalArchive(companyId, document);
    await createInboundOriginalArchive(companyId, {
      ...document,
      data: { attachment: { fileRef: '0'.repeat(64), mime: 'image/jpeg' } },
    });
    expect(await prisma.documentArchive.count({ where: { documentId: document.id } })).toBe(0);
  });

  it('keeps both versions of a replaced expense attachment after the expense is deleted', async () => {
    const registry = new ActionRegistry();
    registerExpenseActions(registry);
    const typeId = 'expense';
    const save = registry.resolve(typeId, 'save-draft')!;
    const remove = registry.resolve(typeId, 'delete')!;
    const buildAttachment = async (text: string, fileName: string) => ({
      fileRef: await upload(text),
      fileName,
      mime: 'application/pdf',
    });
    const data = {
      date: '2026-07-14',
      currency: 'JPY',
      amount: 800,
      description: 'Travel',
      payee: 'Sample Rail',
      attachment: await buildAttachment('initial receipt', 'receipt.pdf'),
    };
    const context = {
      companyId,
      typeId,
      params: {},
      data,
      actor: { id: 'operator', name: 'Test', email: 'test@example.invalid' },
    };
    const id = (await save(context)).document!.id;
    const where = { companyId, sourceDocumentId: id };
    await save({ ...context, documentId: id });
    expect(await prisma.documentArchive.count({ where })).toBe(1);
    await save({
      ...context,
      documentId: id,
      data: { ...data, attachment: await buildAttachment('corrected receipt', 'corrected.pdf') },
    });
    await remove({ ...context, documentId: id, currentStatus: 'draft', params: { reason: 'duplicate' } });
    const changes = await prisma.documentChangeLog.findMany({
      where: { companyId, documentId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(changes).toMatchObject([
      { action: 'update', reason: null },
      { action: 'delete', reason: 'duplicate', after: null },
    ]);
    expect(changes[0].after).toEqual(changes[1].before);
    const rows = await prisma.documentArchive.findMany({ where });
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.documentId === null)).toBe(true);
    expect(rows.map((row) => row.indexSnapshot)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fileName: 'receipt.pdf',
          counterparty: data.payee,
          transactionDate: data.date,
        }),
        expect.objectContaining({
          fileName: 'corrected.pdf',
          counterparty: data.payee,
          transactionDate: data.date,
        }),
      ]),
    );
    for (const row of rows) {
      const expected = computeRetention(
        defaultRetentionCatalog.fileFor('JP'),
        row.archivedAt,
        new Date(data.date),
      );
      expect(row.retentionUntil).toEqual(expected.retentionUntil);
    }
  });
});
