import prisma from '@/prisma/prisma.service';
import { ActionExtensionRegistry } from './actions/action-extensions';
import { ActionRegistry } from './actions/action-registry';
import { registerExpenseActions } from './actions/expense-actions';
import { ContributionRegistry } from './contributions/contribution-registry';
import { buildExpenseDescriptor } from './descriptors/expense.descriptor';
import { FieldKindRegistry, registerCoreFieldKinds } from './descriptors/field-kinds';
import { DocumentTypeRegistry } from './descriptors/type-registry';
import { DocumentsService } from './documents.service';
import { findOwnedDocument } from './persistence';
import { EntityReferenceRegistry } from './references/reference-registry';
import { TransportRegistry } from './transports/transport-registry';

const expense = { description: 'Station visit', amount: 8, currency: 'EUR', date: '2026-12-04' };
const claimant = { id: 'claimant-1', name: 'First Claimant', email: 'claimant@example.test' };
const editor = { id: 'editor-2', name: 'Second Member', email: 'editor@example.test' };

function buildService() {
  const typeRegistry = new DocumentTypeRegistry();
  typeRegistry.register(buildExpenseDescriptor());
  const fieldKindRegistry = new FieldKindRegistry();
  registerCoreFieldKinds(fieldKindRegistry);
  const actionRegistry = new ActionRegistry();
  registerExpenseActions(actionRegistry);
  return new DocumentsService(
    typeRegistry,
    fieldKindRegistry,
    actionRegistry,
    new ActionExtensionRegistry(),
    new EntityReferenceRegistry(),
    new TransportRegistry(),
    new ContributionRegistry(),
  );
}

describe('DocumentsService expense claimant', () => {
  const service = buildService();
  let companyId: string | undefined;

  beforeAll(async () => {
    const company = await prisma.company.create({
      data: {
        name: 'Expense Claimant Test',
        foundedAt: new Date('2020-01-01'),
        address: '1 Test Street',
        postalCode: '75000',
        city: 'Paris',
        country: 'France',
        countryCode: 'FR',
        phone: '+33100000000',
        email: 'expense-claimant-company@example.test',
      },
    });
    companyId = company.id;
  });

  afterAll(async () => {
    if (companyId) await prisma.company.delete({ where: { id: companyId } });
  });

  async function save(data: Record<string, unknown>, actor?: typeof claimant, documentId?: string) {
    if (!companyId) throw new Error('Test company was not created');
    const result = await service.runAction(
      companyId,
      'expense',
      'save-draft',
      { documentId, data: { ...expense, ...data } },
      undefined,
      false,
      actor,
    );
    if (!result.document) throw new Error('Save did not return a document');
    return findOwnedDocument(companyId, 'expense', result.document.id);
  }

  it.each([undefined, editor.id, '', { invalid: true }])(
    'records the creator with submitted claimant %j',
    async (submittedClaimant) => {
      const saved = await save({ claimant: submittedClaimant }, claimant);
      expect(saved.data).toMatchObject({ claimant: claimant.id });
    },
  );

  it('preserves the stored claimant when a different operator edits the expense', async () => {
    if (!companyId) throw new Error('Test company was not created');
    const original = await prisma.documentInstance.create({
      data: { companyId, typeId: 'expense', status: 'draft', data: { ...expense, claimant: claimant.id } },
    });
    const updated = await save({ claimant: editor.id, notes: 'Updated' }, editor, original.id);
    expect(updated.data).toMatchObject({ claimant: claimant.id, notes: 'Updated' });
  });

  it.each([{}, { claimant: null }, { claimant: '' }])(
    'records the editor when the stored expense has %j',
    async (storedData) => {
      if (!companyId) throw new Error('Test company was not created');
      const original = await prisma.documentInstance.create({
        data: { companyId, typeId: 'expense', status: 'draft', data: { ...expense, ...storedData } },
      });
      const updated = await save({ claimant: claimant.id }, editor, original.id);
      expect(updated.data).toMatchObject({ claimant: editor.id });
    },
  );

  it('omits the claimant on an actorless save even if the caller sends an id', async () => {
    const saved = await save({ claimant: claimant.id });
    expect(saved.data).not.toHaveProperty('claimant');
  });

  it('ignores a submitted claimant when an actorless update edits an expense without a claimant', async () => {
    const original = await save({});

    const updated = await save({ claimant: editor.id, notes: 'Updated' }, undefined, original.id);

    expect(updated.id).toBe(original.id);
    expect(updated.data).toMatchObject({ notes: 'Updated' });
    expect(updated.data).not.toHaveProperty('claimant');
  });
});
