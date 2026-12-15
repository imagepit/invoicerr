import type { Prisma } from '../../../../prisma/generated/prisma/client';
import { appendDocumentChange } from './document-change-log';

const actor = { type: 'user' as const, id: 'operator', name: 'Test User', email: 'test@example.invalid' };
const before = {
  id: 'd',
  typeId: 'expense',
  status: 'draft',
  data: { amount: 20, nested: [1] },
  createdAt: new Date(),
  updatedAt: new Date(),
};
const entry = { companyId: 'c', actor, before, after: { ...before, data: { amount: 30 } } };
const create = vi.fn();
const tx = { documentChangeLog: { create } } as unknown as Prisma.TransactionClient;
beforeEach(() => create.mockClear());

it('snapshots only status and data, trims the reason and records the authenticated user', async () => {
  await appendDocumentChange(tx, { ...entry, reason: '  fix  ' });
  expect(create).toHaveBeenCalledWith({
    data: {
      companyId: 'c',
      documentId: 'd',
      typeId: 'expense',
      action: 'update',
      before: { status: 'draft', data: before.data },
      after: { status: 'draft', data: { amount: 30 } },
      actorType: 'user',
      actorId: actor.id,
      actorName: actor.name,
      actorEmail: actor.email,
      reason: 'fix',
    },
  });
});
it('does not attribute key edits to the owner or keep blank reasons', async () => {
  await appendDocumentChange(tx, {
    ...entry,
    reason: '  ',
    actor: { type: 'apiKey', id: 'key-id', name: 'Test import', email: '', owner: actor },
  });
  expect(create.mock.calls[0][0].data).toMatchObject({
    actorType: 'apiKey',
    actorId: 'key-id',
    actorName: 'Test import',
    actorEmail: null,
    reason: null,
  });
});
it('ignores timestamps, errors and object key order but tracks status changes', async () => {
  const after = {
    ...before,
    updatedAt: new Date(0),
    lastActionError: 'new',
    data: { nested: [1], amount: 20 },
  };
  await appendDocumentChange(tx, { ...entry, after });
  expect(create).not.toHaveBeenCalled();
  await appendDocumentChange(tx, { ...entry, after: { ...after, status: 'changed' } });
  expect(create).toHaveBeenCalledOnce();
});
it('skips other types', async () => {
  await appendDocumentChange(tx, { ...entry, before: { ...before, typeId: 'invoice' }, after: null });
  expect(create).not.toHaveBeenCalled();
});
