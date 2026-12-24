import { BadRequestException } from '@nestjs/common';
import JSZip = require('jszip');
import prisma from '@/prisma/prisma.service';
import { exportArchives, parseArchiveQuery, searchArchives, searchTypes } from './archive-search';
import { readArchivedArtifact } from './storage';

vi.mock('./storage', () => ({ readArchivedArtifact: vi.fn() }));

it.each([
  { dateFrom: '2026-02-29' },
  { dateTo: '0000-01-01' },
  { dateFrom: '2026-04-01', dateTo: '2026-03-31' },
  { typeId: 'quote' },
  { amountMax: '0' },
  { amountMin: '1e4', currency: 'JPY' },
  { amountMin: '2.0001', amountMax: '2', currency: 'EUR' },
  { page: '0' },
  { amountMin: ['1', '2'], currency: 'JPY' },
])('rejects an invalid search %j', (raw) =>
  expect(() => parseArchiveQuery(raw)).toThrow(BadRequestException),
);

describe('archive queries in Postgres', () => {
  let companyId: string;
  beforeEach(async () => {
    vi.resetAllMocks();
    const company = await prisma.company.create({
      data: {
        name: 'Sample',
        foundedAt: new Date(0),
        address: '',
        postalCode: '',
        city: '',
        country: 'Japan',
        phone: '',
        email: 'sample@example.invalid',
      },
    });
    companyId = company.id;
  });
  afterEach(async () => {
    await prisma.company.delete({ where: { id: companyId } });
  });
  function original() {
    return {
      companyId,
      sourceTypeId: 'invoice',
      kind: 'DELIVERY' as const,
      contentHash: 'hash',
      uri: 'file:///example',
      indexTransactionDate: new Date('2026-04-01'),
      indexCurrency: 'JPY',
      indexAmount: 1000,
      artifacts: [{ role: 'pdf', mime: 'application/pdf', byteLength: 3, sha256: 'abc' }],
    };
  }
  it('pairs allowed sources and kinds, includes deleted rows, and treats % and _ literally in aliases', async () => {
    const doc = await prisma.documentInstance.create({ data: { companyId, typeId: 'invoice', data: {} } });
    await prisma.documentArchive.createMany({
      data: [
        { ...original(), sourceTypeId: null, documentId: doc.id },
        { ...original(), sourceTypeId: null },
        { ...original(), sourceTypeId: 'credit-note' },
        { ...original(), kind: 'VERDICT' },
        { ...original(), kind: 'ACCEPTANCE' },
        { ...original(), kind: 'INBOUND_ORIGINAL' },
        { ...original(), kind: 'IMPORT_ORIGINAL', indexCounterparty: 'AxyzB' },
        {
          ...original(),
          sourceTypeId: 'received-invoice',
          kind: 'INBOUND_ORIGINAL',
          indexCounterpartyAlias: 'A%_B',
        },
      ],
    });
    expect((await searchArchives(companyId, {}, searchTypes)).total).toBe(3);
    expect((await searchArchives(companyId, {}, [])).total).toBe(0);
    expect((await searchArchives(companyId, { counterparty: 'a%_b' }, searchTypes)).items).toMatchObject([
      { typeId: 'received-invoice', deleted: true },
    ]);
  });
  it('paginates by date, save time and id but exports every matching file including other pages', async () => {
    const archivedAt = new Date();
    await prisma.documentArchive.createMany({
      data: Array.from({ length: 101 }, () => ({ ...original(), archivedAt })),
    });
    const first = await searchArchives(companyId, {}, searchTypes);
    const last = await searchArchives(companyId, { page: 2 }, searchTypes);
    expect(first.total).toBe(101);
    expect(first.items).toHaveLength(100);
    expect(last.items).toHaveLength(1);
    const ids = [...first.items, ...last.items].map((row) => row.id);
    expect(ids).toEqual([...ids].sort().reverse());
    vi.mocked(readArchivedArtifact).mockResolvedValue(Buffer.from('pdf'));
    const zip = await unzip(2);
    expect(Object.keys(zip.files)).toEqual([...ids.map((id) => `${id}_pdf.pdf`), 'index.csv']);
  });
  async function unzip(page = 1) {
    const stream = await exportArchives(companyId, { page }, searchTypes);
    const chunks: Buffer[] = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    await new Promise<void>((resolve, reject) => stream.on('end', resolve).on('error', reject));
    return JSZip.loadAsync(Buffer.concat(chunks), { checkCRC32: true });
  }
  it('quotes cells, neutralizes formulas, strips path separators and records unreadable files', async () => {
    const row = await prisma.documentArchive.create({
      data: {
        ...original(),
        indexSnapshot: { fileName: '../a\\b.pdf' },
        indexCounterparty: '=A"B',
        indexDocumentNumber: '+1',
        artifacts: [...original().artifacts, { role: 'ubl', mime: 'text/xml', byteLength: 3, sha256: 'abc' }],
      },
    });
    vi.mocked(readArchivedArtifact)
      .mockResolvedValueOnce(Buffer.from('pdf'))
      .mockRejectedValueOnce(new Error('private'));
    const zip = await unzip();
    expect(Object.keys(zip.files)).toEqual([`${row.id}_..ab.pdf`, 'index.csv']);
    const csv = await zip.file('index.csv')!.async('nodebuffer');
    expect(csv.toString()).toMatch(/^\uFEFF"取引日"/);
    expect(csv.toString()).toContain(`"'=A""B"`);
    expect(csv.toString()).toContain(`"'+1"`);
    expect(csv.toString()).toContain('読込失敗');
    expect(csv.toString()).not.toContain('private');
  });
  it.each([1, 501])('refuses an oversized export before storage reads (%i rows)', async (count) => {
    const data = original();
    if (count === 1) data.artifacts[0].byteLength = 200_000_001;
    await prisma.documentArchive.createMany({ data: Array.from({ length: count }, () => data) });
    await expect(exportArchives(companyId, {}, searchTypes)).rejects.toThrow(BadRequestException);
    expect(readArchivedArtifact).not.toHaveBeenCalled();
  });
});
