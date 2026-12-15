import { ForbiddenException, NotFoundException } from '@nestjs/common';
import prisma from '@/prisma/prisma.service';
import { DocumentsService } from './documents.service';
import { findOwnedDocument } from './persistence';
vi.mock('./persistence');
vi.mock('@/prisma/prisma.service', () => ({ default: { documentChangeLog: { findMany: vi.fn() } } }));
const service = Object.create(DocumentsService.prototype) as DocumentsService;
const find = vi.mocked(prisma.documentChangeLog.findMany);
beforeEach(() => vi.resetAllMocks());

it('restricts company and key types before paging and includes deleted documents', async () => {
  const rows = [{ action: 'delete', documentId: 'gone' }];
  find.mockResolvedValue(rows as never);
  await expect(
    service.listCompanyHistory('mine', { limit: 900, offset: 2 }, ['expenses:read']),
  ).resolves.toEqual(rows);
  expect(find).toHaveBeenCalledWith({
    where: { companyId: 'mine', typeId: { in: ['expense'] }, createdAt: {} },
    take: 500,
    skip: 2,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  expect(() => service.listCompanyHistory('mine', { typeId: 'received-invoice' }, ['expenses:read'])).toThrow(
    ForbiddenException,
  );
  expect(findOwnedDocument).not.toHaveBeenCalled();
});
it('checks ownership for a live document and skips other types', async () => {
  vi.mocked(findOwnedDocument).mockRejectedValue(new NotFoundException());
  await expect(service.listDocumentHistory('mine', 'expense', 'theirs')).rejects.toThrow(NotFoundException);
  expect(findOwnedDocument).toHaveBeenCalledWith('mine', 'expense', 'theirs');
  await expect(service.listDocumentHistory('mine', 'quote', 'q')).resolves.toEqual([]);
  expect(find).not.toHaveBeenCalled();
});
