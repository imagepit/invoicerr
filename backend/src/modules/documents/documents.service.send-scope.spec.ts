import { vi, type Mock } from 'vitest';

import { ForbiddenException } from '@nestjs/common';

import * as companyEmailTemplates from './actions/company-email-templates';
import { ActionExtensionRegistry } from './actions/action-extensions';
import { ActionRegistry } from './actions/action-registry';
import { registerConvertToInvoiceAction } from './actions/convert-to-invoice';
import { registerInvoiceActions } from './actions/invoice-actions';
import { registerQuoteActions } from './actions/quote-actions';
import { registerRequestSignatureAction } from './actions/request-signature';
import * as b2gRouting from './b2g-routing/b2g-routing';
import { ContributionRegistry } from './contributions/contribution-registry';
import * as countryPolicy from './country-policy/country-policy';
import { DocumentsService } from './documents.service';
import { FieldKindRegistry, registerCoreFieldKinds } from './descriptors/field-kinds';
import { buildInvoiceDescriptor } from './descriptors/invoice.descriptor';
import { buildQuoteDescriptor } from './descriptors/quote.descriptor';
import { DocumentTypeRegistry } from './descriptors/type-registry';
import * as takeNumber from './numbering/take-number';
import * as persistence from './persistence';
import { EntityReferenceRegistry } from './references/reference-registry';
import * as renderInstancePdf from './rendering/render-instance-pdf';
import { TransportRegistry } from './transports/transport-registry';

vi.mock('./persistence');
vi.mock('./rendering/render-instance-pdf');
vi.mock('./actions/company-email-templates');
vi.mock('./archive/archive-on-send');
vi.mock('./numbering/take-number');
vi.mock('./country-policy/country-policy');
vi.mock('./b2g-routing/b2g-routing');
vi.mock('./transports/company-transport');
vi.mock('./tax/load-and-resolve');
// convert-to-invoice fills the new invoice's due date from the company's payment terms (a Prisma read).
vi.mock('@/modules/company/payment-terms/load-payment-terms', () => ({
  defaultInvoiceDueDate: vi.fn().mockResolvedValue(undefined),
}));

/**
 * The `documents:send` gate in `DocumentsService.runAction` (issue imagepit/invoicerr#5): an API key
 * whose scopes lack `documents:send` may still SAVE drafts and CONVERT a quote into a draft invoice,
 * but every action in `SEND_SCOPED_ACTION_IDS` (utils/scope-check.ts) is refused with a named 403
 * BEFORE its handler runs — nothing persisted, numbered or enqueued. A session (`scopes === null`)
 * and an internal caller that passes no scopes at all (`undefined`: the worker's replay, the
 * schedule sweep, demo seeding) behave exactly as before.
 *
 * Same wiring as documents.service.approval.spec.ts / documents.service.invoice.spec.ts: the real
 * quote and invoice descriptors and action handlers, only the Prisma boundary and the country-policy
 * DECISION mocked.
 */
function buildService() {
  const typeRegistry = new DocumentTypeRegistry();
  typeRegistry.register(buildQuoteDescriptor());
  typeRegistry.register(buildInvoiceDescriptor());

  const fieldKindRegistry = new FieldKindRegistry();
  registerCoreFieldKinds(fieldKindRegistry);

  const referenceRegistry = new EntityReferenceRegistry();
  const transportRegistry = new TransportRegistry();
  const queueDispatcher = { enqueueAction: vi.fn().mockResolvedValue(undefined) };
  const mailService = { sendForCompany: vi.fn().mockResolvedValue({ message: 'Email sent successfully' }) };

  const actionRegistry = new ActionRegistry();
  registerQuoteActions(actionRegistry, {
    clientsService: { getClientById: vi.fn().mockResolvedValue(null) } as never,
    mailService: mailService as never,
    typeRegistry,
    referenceRegistry,
    queueDispatcher,
  });
  registerInvoiceActions(actionRegistry, { transportRegistry, queueDispatcher });
  registerConvertToInvoiceAction(actionRegistry);
  const signaturesService = { requestSignature: vi.fn() };
  registerRequestSignatureAction(actionRegistry, signaturesService as never);

  const service = new DocumentsService(
    typeRegistry,
    fieldKindRegistry,
    actionRegistry,
    new ActionExtensionRegistry(),
    referenceRegistry,
    transportRegistry,
    new ContributionRegistry(),
  );
  return { service, queueDispatcher, mailService, signaturesService };
}

const quoteData = {
  client: 'client-1',
  issueDate: '2026-01-01',
  currency: 'EUR',
  lines: [{ description: 'Widget', quantity: 2, unitPrice: 9.9 }],
};

const invoiceData = {
  client: 'client-1',
  issueDate: '2026-01-01',
  dueDate: '2026-01-31',
  currency: 'EUR',
  lines: [{ description: 'Widget', quantity: 2, unit: 'unit', unitPrice: 9.9, vatRate: '20' }],
};

function mockExisting(typeId: 'quote' | 'invoice', status: string) {
  const data = typeId === 'quote' ? quoteData : invoiceData;
  (persistence.findOwnedDocument as Mock).mockResolvedValue({
    id: 'doc-1',
    typeId,
    status,
    data,
    createdAt: new Date(),
    updatedAt: new Date(),
    number: status === 'draft' ? null : 1,
    displayNumber: status === 'draft' ? null : 'DOC-2026-0001',
  });
}

const DRAFT_ONLY_KEY = ['clients:read', 'articles:read', 'quotes:write', 'invoices:write'];
const SENDING_KEY = [...DRAFT_ONLY_KEY, 'documents:send'];

describe('DocumentsService.runAction — the documents:send gate', () => {
  beforeEach(() => {
    (countryPolicy.evaluateCountryPolicy as Mock).mockResolvedValue({ allowed: true });
    // France founds a local invoice cancellation (correction-routes/cancel-policy.ts), so "cancel"
    // gets past the country gate and reaches the scope gate under test.
    (countryPolicy.resolveCompanyCountryCode as Mock).mockResolvedValue('FR');
    (b2gRouting.resolveClientB2gRouting as Mock).mockResolvedValue({ applies: false });
    (takeNumber.takeDocumentNumberForTransition as Mock).mockResolvedValue(undefined);
    (takeNumber.takeDocumentNumberForTransitionWithStatus as Mock).mockResolvedValue({
      document: {
        id: 'doc-1',
        typeId: 'quote',
        status: 'sending',
        data: quoteData,
        createdAt: new Date(),
        updatedAt: new Date(),
        number: 1,
        displayNumber: 'QUOTE-2026-0001',
      },
      numbered: { number: 1, displayNumber: 'QUOTE-2026-0001' },
    });
    (renderInstancePdf.renderDocumentInstance as Mock).mockResolvedValue({
      pdf: Buffer.from('%PDF-fake'),
      totals: {
        currency: 'EUR',
        lines: [],
        netMinor: 0,
        vatMinor: 0,
        grossMinor: 0,
        vatBreakdown: [],
        warnings: [],
      },
      referenceLabels: {},
      companyName: 'Test Co',
    });
    (companyEmailTemplates.getCompanyDocumentEmailTemplates as Mock).mockResolvedValue({});
  });
  afterEach(() => vi.resetAllMocks());

  // Each case: [typeId, actionId, the status the record is in for that action to be available].
  const refusedCases: [typeId: 'quote' | 'invoice', actionId: string, status: string][] = [
    ['invoice', 'send', 'draft'],
    ['invoice', 'validate', 'draft'],
    ['invoice', 'cancel', 'sent'],
    ['quote', 'send', 'draft'],
    ['quote', 'request-signature', 'sent'],
  ];

  it.each(refusedCases)(
    'refuses %s "%s" to a key without documents:send — named 403, nothing persisted, numbered, enqueued or mailed',
    async (typeId, actionId, status) => {
      mockExisting(typeId, status);
      const { service, queueDispatcher, mailService, signaturesService } = buildService();

      const call = service.runAction(
        'company-1',
        typeId,
        actionId,
        {
          documentId: 'doc-1',
          data: typeId === 'quote' ? quoteData : invoiceData,
          params: typeId === 'quote' && actionId === 'send' ? { recipient: 'client@example.com' } : {},
        },
        'OWNER', // an OWNER's key: the approval threshold would never have stopped it
        false,
        undefined,
        DRAFT_ONLY_KEY,
      );

      await expect(call).rejects.toBeInstanceOf(ForbiddenException);
      await expect(call).rejects.toThrow(new RegExp(`cannot run "${actionId}".*documents:send`));
      expect(persistence.upsertDocument).not.toHaveBeenCalled();
      expect(persistence.updateDocumentStatus).not.toHaveBeenCalled();
      expect(takeNumber.takeDocumentNumberForTransition).not.toHaveBeenCalled();
      expect(takeNumber.takeDocumentNumberForTransitionWithStatus).not.toHaveBeenCalled();
      expect(queueDispatcher.enqueueAction).not.toHaveBeenCalled();
      expect(mailService.sendForCompany).not.toHaveBeenCalled();
      expect(signaturesService.requestSignature).not.toHaveBeenCalled();
    },
  );

  it('lets the same draft-only key save a quote draft', async () => {
    (persistence.upsertDocument as Mock).mockResolvedValue({
      id: 'doc-1',
      typeId: 'quote',
      status: 'draft',
      data: quoteData,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const { service } = buildService();

    const result = await service.runAction(
      'company-1',
      'quote',
      'save-draft',
      { data: quoteData },
      'OWNER',
      false,
      undefined,
      DRAFT_ONLY_KEY,
    );

    expect(result.changed).toBe(true);
    expect(result.document).toMatchObject({ status: 'draft' });
  });

  it('lets the same draft-only key convert a quote into a draft invoice', async () => {
    mockExisting('quote', 'draft');
    // No invoice raised from this quote yet (quote-invoicing-guard.ts).
    (persistence.findInvoicesRaisedFromQuote as Mock).mockResolvedValue([]);
    (persistence.upsertDocument as Mock).mockResolvedValue({
      id: 'invoice-1',
      typeId: 'invoice',
      status: 'draft',
      data: invoiceData,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const { service } = buildService();

    const result = await service.runAction(
      'company-1',
      'quote',
      'convert-to-invoice',
      { documentId: 'doc-1', data: quoteData },
      'OWNER',
      false,
      undefined,
      DRAFT_ONLY_KEY,
    );

    expect(persistence.upsertDocument).toHaveBeenCalledWith(
      'company-1',
      'invoice',
      undefined,
      'draft',
      expect.anything(),
    );
    expect(result.document).toMatchObject({ typeId: 'invoice', status: 'draft' });
  });

  // The three callers that must keep sending exactly as before: a key that DOES carry the scope, a
  // session (`null`), and an internal caller with no request behind it (`undefined`).
  it.each([
    ['a key with documents:send', SENDING_KEY],
    ['a session (scopes === null)', null],
    ['an internal caller (no scopes argument)', undefined],
  ] as const)('lets %s send a quote', async (_label, scopes) => {
    mockExisting('quote', 'draft');
    const { service, queueDispatcher } = buildService();

    const result = await service.runAction(
      'company-1',
      'quote',
      'send',
      { documentId: 'doc-1', data: quoteData, params: { recipient: 'client@example.com' } },
      'OWNER',
      false,
      undefined,
      scopes === undefined ? undefined : scopes === null ? null : [...scopes],
    );

    expect(result.changed).toBe(true);
    expect(result.document).toMatchObject({ status: 'sending' });
    expect(queueDispatcher.enqueueAction).toHaveBeenCalled();
  });
});
