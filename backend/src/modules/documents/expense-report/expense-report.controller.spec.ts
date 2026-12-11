import { INestApplication } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { NextFunction, Request, Response } from 'express';

import { REQUIRES_DOCUMENT_TYPE_SCOPE_KEY, REQUIRES_SCOPE_KEY } from '@/utils/scope-check';
import { AttachmentsService } from '../attachments/attachments.service';
import { DocumentsController } from '../documents.controller';
import { DocumentsModule } from '../documents.module';
import { DocumentsService } from '../documents.service';
import { DocumentEventsBridge } from '../queue/document-events-bridge';
import { DocumentSchedulesService } from '../schedules/schedules.service';
import { ShareLinksService } from '../share-links/share-links.service';
import { ExpenseReportController } from './expense-report.controller';
import { ExpenseReportService } from './expense-report.service';

describe('GET /api/documents/expense-report/pdf', () => {
  const generatePdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-expense'));
  const renderInstancePdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-document'));
  const fullQuery = { claimant: 'self', dateFrom: '2026-11-01', dateTo: '2026-11-30' };
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    const controllers = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, DocumentsModule).filter(
      (controller: unknown) =>
        [ExpenseReportController, DocumentsController].some((entry) => entry === controller),
    );
    const module = await Test.createTestingModule({
      controllers,
      providers: [
        { provide: ExpenseReportService, useValue: { generatePdf } },
        { provide: DocumentsService, useValue: { renderInstancePdf } },
        { provide: DocumentSchedulesService, useValue: {} },
        { provide: ShareLinksService, useValue: {} },
        { provide: DocumentEventsBridge, useValue: {} },
        { provide: AttachmentsService, useValue: {} },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, { companyId: 'company', role: req.get('Test-Role'), user: { id: 'self' } });
      next();
    });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    generatePdf.mockClear();
    renderInstancePdf.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function get(role: string, query: URLSearchParams = new URLSearchParams(fullQuery)) {
    return fetch(`${baseUrl}/api/documents/expense-report/pdf?${query}`, {
      headers: { 'Test-Role': role },
    });
  }

  it('uses only the fixed expenses read scope', () => {
    expect(Reflect.getMetadata(REQUIRES_SCOPE_KEY, ExpenseReportController.prototype.downloadPdf)).toEqual([
      'expenses:read',
    ]);
    expect(
      Reflect.getMetadata(REQUIRES_DOCUMENT_TYPE_SCOPE_KEY, ExpenseReportController.prototype.downloadPdf),
    ).toBeUndefined();
  });

  it('dispatches the static route to the expense report and still dispatches document PDFs by ID', async () => {
    const response = await get('MEMBER');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/pdf');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment/);
    expect(await response.text()).toBe('%PDF-expense');
    expect(generatePdf).toHaveBeenCalledWith('company', fullQuery);
    expect(generatePdf.mock.calls[0]?.[1]).not.toHaveProperty('generatedOn');
    expect(renderInstancePdf).not.toHaveBeenCalled();

    const document = await fetch(`${baseUrl}/api/documents/doc-1/pdf?typeId=invoice`);
    expect(await document.text()).toBe('%PDF-document');
    expect(renderInstancePdf).toHaveBeenCalledWith('company', 'invoice', 'doc-1');
  });

  it.each(['ADMIN', 'OWNER'])('allows an %s to select a single claimant and category', async (role) => {
    const params = { ...fullQuery, claimant: 'someone-else', category: 'travel' };
    const response = await get(role, new URLSearchParams(params));
    expect(response.status).toBe(200);
    expect(generatePdf).toHaveBeenCalledWith('company', params);
  });

  it('refuses another claimant for a MEMBER', async () => {
    const response = await get('MEMBER', new URLSearchParams({ ...fullQuery, claimant: 'someone-else' }));
    expect(response.status).toBe(403);
    expect(generatePdf).not.toHaveBeenCalled();
  });

  it.each(['2026-11-30', '2026-12-01', '2026-12-02'])('accepts generatedOn %s', async (generatedOn) => {
    vi.setSystemTime(new Date('2026-12-01T23:15:00Z'));
    const params = { ...fullQuery, generatedOn };
    const response = await get('MEMBER', new URLSearchParams(params));
    expect(response.status).toBe(200);
    expect(generatePdf).toHaveBeenCalledWith('company', params);
  });

  it.each(['2026-11-29', '2026-12-03', '2026-12-1', '2026-11-31', ''])(
    'returns 400 for invalid generatedOn %j',
    async (generatedOn) => {
      vi.setSystemTime(new Date('2026-12-01T23:15:00Z'));
      const response = await get('OWNER', new URLSearchParams({ ...fullQuery, generatedOn }));
      expect(response.status).toBe(400);
      expect(generatePdf).not.toHaveBeenCalled();
    },
  );

  it.each([
    'dateFrom=2026-11-01&dateTo=2026-11-30',
    'claimant=%20&dateFrom=2026-11-01&dateTo=2026-11-30',
    'claimant=self&claimant=other&dateFrom=2026-11-01&dateTo=2026-11-30',
    'claimant=self&dateFrom=2026-11-01',
    'claimant=self&dateFrom=2026-02-31&dateTo=2026-03-01',
    'claimant=self&dateFrom=2026-12-01&dateTo=2026-11-30',
    'claimant=self&dateFrom=2026-11-01&dateTo=2026-11-30&category=travel&category=other',
  ])('returns 400 for invalid parameters: %s', async (query) => {
    const response = await get('OWNER', new URLSearchParams(query));
    expect(response.status).toBe(400);
    expect(generatePdf).not.toHaveBeenCalled();
  });
});
