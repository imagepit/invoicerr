import { z } from 'zod';
import { fromMinor } from '@/utils/financial';
import { resolveClientLabels } from '../accounting-export/client-labels';
import { buildInvoiceDescriptor } from '../descriptors/invoice.descriptor';
import { computeDocumentTotals } from '../totals/compute-totals';

const invoice = buildInvoiceDescriptor();
const day = z.iso.date();

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function gross(data: Record<string, unknown>, currency: string | null) {
  if (!currency || !Array.isArray(data.lines) || !data.lines.length) return null;
  try {
    const totals = computeDocumentTotals(invoice, data);
    return fromMinor(totals.grossMinor, currency);
  } catch {
    // A malformed legacy line must not prevent preservation of the original bytes.
    return null;
  }
}

type Source = { data: unknown; displayNumber?: string | null };

export function searchIndex(
  typeId: string,
  source: Source,
  clientName: string | null = null,
  issueDate?: Date,
) {
  const data = (source.data ?? {}) as Record<string, unknown>;
  const issued = typeId === 'invoice';
  const received = typeId === 'received-invoice';
  const currency = text(data.currency)?.toUpperCase() ?? null;
  const date = text(issued || received ? data.issueDate : data.date)?.split('T')[0];
  const amount = issued ? gross(data, currency) : received ? data.grossAmount : data.amount;
  const name = clientName === '(unnamed client)' ? null : text(clientName);
  const party = issued ? name : received ? (text(data.supplier) ?? name) : text(data.payee);
  return {
    indexTransactionDate:
      issueDate ?? (date && day.safeParse(date).success && !date.startsWith('0000') ? new Date(date) : null),
    indexAmount:
      typeof amount === 'number' && Number.isFinite(amount) && Math.abs(amount) < 1e16 ? amount : null,
    indexCurrency: currency,
    indexCounterparty: party,
    indexCounterpartyAlias: received && name !== party ? name : null,
    indexDocumentNumber: issued ? text(source.displayNumber) : received ? text(data.supplierNumber) : null,
  };
}

// Resolve the company-scoped primary contact only at write time. A failed lookup leaves
// the independent fields searchable, including any supplier printed on the receipt.
export async function captureIndex(companyId: string, typeId: string, source: Source, issueDate?: Date) {
  const data = (source.data ?? {}) as Record<string, unknown>;
  const id = text(
    typeId === 'invoice' ? data.client : typeId === 'received-invoice' ? data.supplierClient : null,
  );
  const name = id
    ? await resolveClientLabels(companyId, [id])
        .then((labels) => labels.get(id))
        .catch(() => null)
    : null;
  return searchIndex(typeId, source, name, issueDate);
}
