import { buildExpenseDescriptor } from './expense.descriptor';
import { FieldKindRegistry, registerCoreFieldKinds } from './field-kinds';
import { validateAgainstDescriptor } from './validate';

describe('expense travel fields', () => {
  const { fields } = buildExpenseDescriptor();
  const registry = new FieldKindRegistry();
  registerCoreFieldKinds(registry);

  const expense = { description: 'Station visit', amount: 800, currency: 'JPY', date: '2026-12-04' };

  it.each(['departure', 'arrival', 'route'])('declares %s as optional text', (key) => {
    expect(fields.find((field) => field.key === key)).toMatchObject({ kind: 'text', required: false });
  });

  it('declares an optional one-way or round-trip selection', () => {
    const tripType = fields.find((field) => field.key === 'tripType');
    expect(tripType).toMatchObject({ kind: 'select', required: false });
    expect(tripType?.options?.map((option) => option.value)).toEqual(['one-way', 'round-trip']);
  });

  it('declares an optional hidden reference to the claimant', () => {
    expect(fields.find((field) => field.key === 'claimant')).toMatchObject({
      kind: 'hiddenReference',
      entity: 'user',
      required: false,
    });
  });

  it('accepts an existing expense without the new fields', () => {
    expect(validateAgainstDescriptor(fields, expense, registry)).toEqual([]);
  });

  it.each(['one-way', 'round-trip'])('accepts an expense for a %s journey', (tripType) => {
    const travel = { departure: 'North Station', arrival: 'South Station', route: 'Example Line', tripType };
    expect(validateAgainstDescriptor(fields, { ...expense, ...travel }, registry)).toEqual([]);
  });

  it('rejects an unknown trip type', () => {
    expect(validateAgainstDescriptor(fields, { ...expense, tripType: 'multi-stop' }, registry)).toEqual([
      expect.objectContaining({ key: 'tripType' }),
    ]);
  });
});
