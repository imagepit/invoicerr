import { createInboundOriginalArchive } from '../archive/inbound-original';
import { DocumentWebhookEmitter } from '../queue/document-webhooks';
import { ActionRegistry } from './action-registry';
import { performSaveDraft, registerDeleteAction } from './generic-actions';

export function registerExpenseActions(registry: ActionRegistry, webhooks?: DocumentWebhookEmitter): void {
  registry.register(
    'expense',
    'save-draft',
    async ({ companyId, documentId, data, allowedFromStatuses, referencedDocumentIds, actor, params }) => {
      const result = await performSaveDraft(
        companyId,
        'expense',
        documentId,
        data,
        webhooks,
        allowedFromStatuses,
        referencedDocumentIds,
        actor && { actor, reason: params.reason },
      );
      await createInboundOriginalArchive(companyId, result.document);
      return result;
    },
  );
  registerDeleteAction(registry, 'expense', webhooks);
}
