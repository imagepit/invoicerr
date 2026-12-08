import { clientNameFromContact } from '@/modules/clients/person-name';
import prisma from '@/prisma/prisma.service';
import { derivePrimaryContactFields } from '@/modules/clients/primary-contact';

/**
 * Resolves a batch of `Client.id`s to a human-readable label, for the
 * accounting export's own "client" column: a document's own `data.client` field (an invoice's/credit
 * note's billable party) is a bare id, never a name.
 *
 * ONE query for however many distinct client ids the export's rows reference - the same "one query,
 * many rows" shape `settlement/payments.ts`'s own `sumPaidMinorByDocument` already holds. A client id
 * with no matching row (deleted since, or a data anomaly) is simply absent from the returned map -  * callers fall back to the raw id, an honest default, never a crash over one bad reference.
 */
export async function resolveClientLabels(
  companyId: string,
  clientIds: readonly string[],
): Promise<Map<string, string>> {
  const uniqueIds = [...new Set(clientIds)];
  if (uniqueIds.length === 0) return new Map();

  const clients = await prisma.client.findMany({
    where: { companyId, id: { in: uniqueIds } },
    select: {
      id: true,
      name: true,
      type: true,
      country: true,
      countryCode: true,
      contacts: { select: { firstName: true, lastName: true, email: true, phone: true, isPrimary: true } },
    },
  });

  return new Map(clients.map((client) => [client.id, labelFor(client)]));
}

function labelFor(client: {
  name: string;
  type: string;
  country: string;
  countryCode: string | null;
  contacts: Parameters<typeof derivePrimaryContactFields>[0];
}): string {
  const primary = derivePrimaryContactFields(client.contacts);
  return (
    clientNameFromContact({
      ...client,
      firstName: primary.contactFirstname,
      lastName: primary.contactLastname,
    }) || '(unnamed client)'
  );
}
