import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '../../../../prisma/generated/prisma/client';
import type { ActionActor, DocumentInstanceResult } from '../actions/action-registry';

export const HISTORY_TYPES = ['received-invoice', 'expense'];

export interface DocumentChange {
  actor: ActionActor;
  reason?: unknown;
}

interface Entry extends DocumentChange {
  companyId: string;
  before: DocumentInstanceResult;
  after: DocumentInstanceResult | null;
}

function snapshot({ status, data }: DocumentInstanceResult) {
  return { status, data: data as Prisma.InputJsonValue };
}

export async function appendDocumentChange(tx: Prisma.TransactionClient, entry: Entry) {
  const { companyId, actor, reason } = entry;
  const { id: documentId, typeId } = entry.before;
  if (!HISTORY_TYPES.includes(typeId)) return;
  const before = snapshot(entry.before);
  const after = entry.after && snapshot(entry.after);
  if (isDeepStrictEqual(before, after)) return;
  await tx.documentChangeLog.create({
    data: {
      companyId,
      documentId,
      typeId,
      action: after ? 'update' : 'delete',
      before,
      after: after ?? undefined,
      reason: typeof reason === 'string' ? reason.trim() || null : null,
      actorType: actor.type ?? 'user',
      actorId: actor.id,
      actorName: actor.name,
      actorEmail: actor.type === 'apiKey' ? null : actor.email,
    },
  });
}
