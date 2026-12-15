import { BadRequestException } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import { DOCUMENT_TYPE_SCOPE_BREADTH_KEY, REQUIRES_DOCUMENT_TYPE_SCOPE_KEY } from '@/utils/scope-check';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

it('registers company history before dynamic routes and requires document read scope', () => {
  const p = DocumentsController.prototype;
  const names = Object.getOwnPropertyNames(p);
  const dynamic = names.findIndex((name) => {
    const handler = p[name as keyof DocumentsController];
    return typeof handler === 'function' && Reflect.getMetadata(PATH_METADATA, handler)?.startsWith(':id');
  });
  expect(names.indexOf('listCompanyHistory')).toBeLessThan(dynamic);
  expect(Reflect.getMetadata(PATH_METADATA, p.listCompanyHistory)).toBe('history');
  expect(Reflect.getMetadata(PATH_METADATA, p.listDocumentHistory)).toBe(':id/history');
  expect(Reflect.getMetadata(DOCUMENT_TYPE_SCOPE_BREADTH_KEY, p.listCompanyHistory)).toBe('every-type');
  for (const fn of [p.listCompanyHistory, p.listDocumentHistory])
    expect(Reflect.getMetadata(REQUIRES_DOCUMENT_TYPE_SCOPE_KEY, fn)).toBe('read');
});
it('rejects invalid history bounds and pagination', () => {
  const c = new DocumentsController({} as DocumentsService, null!, null!, null!, null!);
  expect(() => c.listCompanyHistory('c', null, undefined, '2025-02-29')).toThrow(BadRequestException);
  expect(() => c.listCompanyHistory('c', null, undefined, '2025-04-01', '2025-03-31')).toThrow(
    BadRequestException,
  );
  expect(() => c.listCompanyHistory('c', null, undefined, undefined, undefined, '-1')).toThrow(
    BadRequestException,
  );
});
