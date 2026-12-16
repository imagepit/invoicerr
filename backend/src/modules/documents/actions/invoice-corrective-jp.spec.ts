import { vi } from 'vitest';
import prisma from '@/prisma/prisma.service';
import { ActionRegistry } from './action-registry';
import { registerCreditNoteActions } from './credit-note-actions';
import { registerInvoiceActions } from './invoice-actions';
import { EntityReferenceRegistry } from '../references/reference-registry';
import { TransportRegistry } from '../transports/transport-registry';
import { resolveUnsettledInvoiceBalances } from '../settlement/unsettled-invoices';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';

// Keep PostgreSQL, numbering, settlement and both issuance handlers real.
// No external transmission or client setup is needed to race the transactions.
vi.mock('./client-issuance-readiness', () => ({ assertClientReadyForInvoice: vi.fn() }));
vi.mock('./invoice-identifier-readiness', () => ({ assertInvoiceIdentifiersPresent: vi.fn() }));
vi.mock('../tax/load-and-resolve', () => ({
  resolveInvoiceCrossBorderTaxForCompany: async (_id: string, data: unknown) => ({ data }),
}));

const registry = new ActionRegistry();
const transportRegistry = new TransportRegistry();
transportRegistry.register('email', 'Email', { send: vi.fn() });
const deps = { transportRegistry, queueDispatcher: { enqueueAction: vi.fn() } };
registerInvoiceActions(registry, deps);
registerCreditNoteActions(registry, { ...deps, referenceRegistry: new EntityReferenceRegistry() });

let companyId: string;
const base = {
  currency: 'JPY',
  issueDate: '2026-12-01',
  dueDate: '2026-12-20',
  lines: [{ description: 'Work', quantity: 1, unitPrice: 100, vatRate: '10' }],
};
beforeEach(async () => {
  deps.queueDispatcher.enqueueAction.mockClear();
  const company = await prisma.company.create({
    data: {
      name: 'Example KK',
      foundedAt: new Date('2020-01-01'),
      address: '1',
      postalCode: '0000000',
      city: 'Tokyo',
      country: 'Japan',
      countryCode: 'JP',
      currency: 'JPY',
      invoiceTransportId: 'email',
      phone: '000',
      email: `jp-${crypto.randomUUID()}@example.invalid`,
    },
  });
  companyId = company.id;
});
afterEach(async () => {
  await prisma.company.delete({ where: { id: companyId } });
});

async function draft(original?: string) {
  const data = original ? { ...base, correctsInvoiceId: original } : base;
  const { id } = await prisma.documentInstance.create({
    data: { companyId, typeId: 'invoice', status: 'draft', data },
  });
  return { id, data };
}

function act(action: string, doc: Awaited<ReturnType<typeof draft>>, status?: string) {
  return registry.resolve('invoice', action)!({
    companyId,
    typeId: 'invoice',
    documentId: doc.id,
    data: doc.data,
    params: { amount: 1 },
    currentStatus: status ?? (action === 'record-payment' ? 'sent' : 'draft'),
  });
}

it.each(['validate', 'send'])(
  'takes the next ordinary number on %s, reserving the original even while sending',
  async (action) => {
    const old = await draft();
    expect((await act('validate', old)).document?.number).toBe(1);
    const next = await draft(old.id);
    expect((await act(action, next)).document?.number).toBe(2);
    await expect(act('validate', await draft(old.id))).rejects.toMatchObject({ status: 409 });
  },
);

it.each(['validated', 'sent', 'imported', 'sending'])(
  'refuses to send the original without changing its number or queue when the replacement is %s',
  async (status) => {
    const old = await draft();
    const original = (await act('validate', old)).document!;
    const next = await draft(old.id);
    await act(status === 'sending' ? 'send' : 'validate', next);
    if (status === 'sent' || status === 'imported')
      await prisma.documentInstance.update({ where: { id: next.id }, data: { status } });

    const queued = deps.queueDispatcher.enqueueAction.mock.calls.length;
    await expect(act('send', old, 'validated')).rejects.toMatchObject({
      status: 409,
      message:
        status === 'sending'
          ? '修正版の送付中です。送付結果を確認してください。'
          : '修正済みの請求書です。修正版を選択してください。',
    });
    expect(await prisma.documentInstance.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
      status: 'validated',
      number: original.number,
      displayNumber: original.displayNumber,
    });
    expect(deps.queueDispatcher.enqueueAction).toHaveBeenCalledTimes(queued);
  },
);

it('queues the original after delivery of its replacement failed', async () => {
  const old = await draft();
  await act('validate', old);
  const next = await draft(old.id);
  await act('send', next);
  await prisma.documentInstance.update({ where: { id: next.id }, data: { status: 'send_failed' } });

  await act('send', old, 'validated');
  expect(deps.queueDispatcher.enqueueAction).toHaveBeenLastCalledWith(
    expect.objectContaining({ documentId: old.id, actionId: 'send' }),
  );
});

it('queues a German invoice even when another issued invoice references it as the original', async () => {
  await prisma.company.update({ where: { id: companyId }, data: { country: 'Germany', countryCode: 'DE' } });
  const old = await draft();
  await act('validate', old);
  await act('validate', await draft(old.id));

  await act('send', old, 'validated');
  expect(deps.queueDispatcher.enqueueAction).toHaveBeenCalledWith(
    expect.objectContaining({ documentId: old.id, actionId: 'send' }),
  );
});

it('serializes concurrent corrections and rolls back the losing transition and number', async () => {
  const old = await draft();
  await act('validate', old);
  const candidates = await Promise.all([draft(old.id), draft(old.id)]);
  const results = await Promise.allSettled(candidates.map((doc) => act('validate', doc)));
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
  expect(await prisma.documentInstance.count({ where: { companyId, status: 'draft', number: null } })).toBe(
    1,
  );
  expect((await act('validate', await draft())).document?.number).toBe(3);
});

it.each(['payment', 'credit'])('checks again after a %s arrives between save and issue', async (kind) => {
  const old = await draft();
  await prisma.documentInstance.update({ where: { id: old.id }, data: { status: 'sent' } });
  const next = await draft(old.id);
  await act('save-draft', next);
  if (kind === 'payment') await act('record-payment', old);
  else
    await prisma.documentInstance.create({
      data: { companyId, typeId: 'credit-note', status: 'sent', data: { invoice: old.id } },
    });
  for (const action of ['save-draft', 'validate', 'send'])
    await expect(act(action, next)).rejects.toMatchObject({ status: 409 });
});

it('leaves just the latest balance and refuses payments and credit notes on an original', async () => {
  const old = await draft();
  const one = await draft(old.id);
  const two = await draft(one.id);
  for (const doc of [old, one, two]) {
    await act('validate', doc);
    await prisma.documentInstance.update({ where: { id: doc.id }, data: { status: 'sent' } });
  }
  const invoices = await prisma.documentInstance.findMany({ where: { companyId } });
  const balances = await resolveUnsettledInvoiceBalances(companyId, buildInvoiceDescriptor(), invoices);
  expect(balances.map((b) => b.invoice.id)).toEqual([two.id]);
  await expect(act('record-payment', old)).rejects.toMatchObject({ status: 409 });
  await expect(
    registry.resolve('credit-note', 'save-draft')!({
      companyId,
      typeId: 'credit-note',
      params: {},
      data: { invoice: old.id, currency: 'JPY', correctedLines: ['line-1'] },
    }),
  ).rejects.toMatchObject({ status: 409 });
});

it('keeps the number reserved on delivery failure and lets that same replacement retry', async () => {
  const old = await draft();
  await act('validate', old);
  const next = await draft(old.id);
  await act('send', next);
  await prisma.documentInstance.update({ where: { id: next.id }, data: { status: 'send_failed' } });
  await expect(act('send', await draft(old.id))).rejects.toMatchObject({ status: 409 });
  expect((await act('send', next)).document?.number).toBe(2);
});
