import { vi } from 'vitest';

import { createInboundOriginalArchive } from '../archive/inbound-original';
import { upsertDocument } from '../persistence';
import { readInboundFile } from '../received-invoices/storage';
import { ActionRegistry } from './action-registry';
import { registerReceivedInvoiceActions } from './received-invoice-actions';

vi.mock('../archive/inbound-original');
vi.mock('../persistence');
vi.mock('../received-invoices/storage');

it('archives the saved received invoice for each edit, including the file reference and updated amount', async () => {
  const registry = new ActionRegistry();
  registerReceivedInvoiceActions(registry);
  const receive = registry.resolve('received-invoice', 'receive')!;
  const typeId = 'received-invoice';
  vi.mocked(readInboundFile).mockResolvedValue(null);
  vi.mocked(upsertDocument).mockImplementation(async (_company, _type, id, status, data) => ({
    id: id ?? 'first-invoice',
    typeId,
    status,
    data,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  const data = { fileRef: 'first.pdf', fileMime: 'application/pdf', grossAmount: 1000 };
  const context = {
    actor: { type: 'user' as const, id: 'operator', name: 'Test User', email: 'test@example.invalid' },
    companyId: 'c',
    typeId,
    params: {},
    data,
  };

  await receive(context);
  await receive({ ...context, documentId: 'first-invoice', data: { ...data, fileRef: 'replacement.pdf' } });
  await receive({
    ...context,
    documentId: 'first-invoice',
    params: { reason: 'correct amount' },
    data: { ...data, fileRef: 'replacement.pdf', grossAmount: 1200 },
  });
  expect(vi.mocked(upsertDocument).mock.calls[1][6]?.change).toEqual({
    actor: context.actor,
    reason: undefined,
  });
  expect(vi.mocked(upsertDocument).mock.calls[2][6]?.change).toEqual({
    actor: context.actor,
    reason: 'correct amount',
  });
  expect(createInboundOriginalArchive).toHaveBeenCalledTimes(3);
  expect(createInboundOriginalArchive).toHaveBeenLastCalledWith(
    'c',
    expect.objectContaining({
      id: 'first-invoice',
      data: expect.objectContaining({ fileRef: 'replacement.pdf', grossAmount: 1200 }),
    }),
  );
});
