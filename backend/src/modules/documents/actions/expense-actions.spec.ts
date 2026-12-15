import { vi } from 'vitest';

import { createInboundOriginalArchive } from '../archive/inbound-original';
import { upsertDocument } from '../persistence';
import { ActionRegistry } from './action-registry';
import { registerExpenseActions } from './expense-actions';

vi.mock('../archive/inbound-original');
vi.mock('../persistence');

it('archives the persisted expense and preserves the draft action references, status guard and webhook', async () => {
  const registry = new ActionRegistry();
  const webhooks = { dispatch: vi.fn() };
  registerExpenseActions(registry, webhooks);
  const data = { amount: 1200, date: '2026-02-01', attachment: { fileRef: 'receipt' } };
  const document = {
    id: 'expense-1',
    typeId: 'expense',
    status: 'draft',
    data,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  vi.mocked(upsertDocument).mockResolvedValue(document);
  const save = registry.resolve('expense', 'save-draft')!;
  const input = {
    companyId: 'c',
    typeId: 'expense',
    data,
    params: {},
    allowedFromStatuses: ['draft'],
    referencedDocumentIds: ['ref'],
  };

  await expect(save(input)).resolves.toMatchObject({ changed: true, document });
  await save({ ...input, documentId: document.id });
  expect(upsertDocument).toHaveBeenLastCalledWith('c', 'expense', document.id, 'draft', data, ['draft'], {
    referencedDocumentIds: ['ref'],
  });
  expect(createInboundOriginalArchive).toHaveBeenCalledTimes(2);
  expect(createInboundOriginalArchive).toHaveBeenLastCalledWith('c', document);
  expect(webhooks.dispatch).toHaveBeenCalledTimes(1);
});
