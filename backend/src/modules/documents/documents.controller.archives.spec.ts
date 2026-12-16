import { BadRequestException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { DOCUMENT_TYPE_SCOPE_BREADTH_KEY, REQUIRES_DOCUMENT_TYPE_SCOPE_KEY } from '@/utils/scope-check';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

it('registers literal archive paths before the dynamic document routes with read access', () => {
  const prototype = DocumentsController.prototype;
  const routes = Object.getOwnPropertyNames(prototype);
  const paths = {
    searchArchives: 'archives/search',
    exportArchives: 'archives/search/export',
    listCompanyArchives: 'archives',
    downloadCompanyArchiveOriginal: 'archives/:archiveId/original',
    verifyCompanyArchive: 'archives/:archiveId/verify',
  } as const;
  const dynamic = routes.findIndex((name) => {
    const handler = prototype[name as keyof DocumentsController];
    return typeof handler === 'function' && Reflect.getMetadata(PATH_METADATA, handler)?.startsWith(':id');
  });
  for (const name of Object.keys(paths) as (keyof typeof paths)[]) {
    expect(routes.indexOf(name)).toBeLessThan(dynamic);
    expect(Reflect.getMetadata(PATH_METADATA, prototype[name])).toBe(paths[name]);
    expect(Reflect.getMetadata(REQUIRES_DOCUMENT_TYPE_SCOPE_KEY, prototype[name])).toBe('read');
    expect(Reflect.getMetadata(DOCUMENT_TYPE_SCOPE_BREADTH_KEY, prototype[name])).toBe('every-type');
  }
  expect(Reflect.getMetadata(REQUIRES_DOCUMENT_TYPE_SCOPE_KEY, prototype.verifyDocumentArchive)).toBe(
    'write',
  );
});

it('rejects invalid dates and expands date-only bounds to the entire UTC day', async () => {
  const service = { listCompanyArchives: vi.fn() };
  const controller = new DocumentsController(
    service as unknown as DocumentsService,
    null!,
    null!,
    null!,
    null!,
  );
  expect(() => controller.listCompanyArchives('c', null, undefined, '2026-02-30')).toThrow(
    BadRequestException,
  );
  expect(() => controller.listCompanyArchives('c', null, undefined, undefined, 'yesterday')).toThrow(
    BadRequestException,
  );
  await controller.listCompanyArchives('c', null, undefined, '2026-02-27', '2026-02-28');
  expect(service.listCompanyArchives).toHaveBeenCalledWith(
    'c',
    expect.objectContaining({
      from: new Date('2026-02-27T00:00:00Z'),
      to: new Date('2026-02-28T23:59:59.999Z'),
    }),
    null,
  );
});
