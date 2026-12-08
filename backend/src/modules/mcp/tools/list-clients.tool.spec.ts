import { vi } from 'vitest';
import { z } from 'zod';

import type { ClientsService } from '@/modules/clients/clients.service';

import { listClientsTool } from './list-clients.tool';
import { ToolContext } from './types';

// Adapted from the removed compliance engine's own `list_clients.tool.spec.ts` (git tag
// `avant-refonte-documents`) — only the ToolContext.services shape changed
// (documentsService/shareLinksService replace quotesService/invoicesService/pdfLinksService).
describe('listClientsTool', () => {
  type SearchClients = ClientsService['searchClients'];
  type SearchResults = Awaited<ReturnType<SearchClients>>;

  function buildContext(searchClients: SearchClients): ToolContext {
    return {
      companyId: 'company1',
      scopes: ['clients:read'],
      baseUrl: 'http://localhost:4000',
      services: {
        clientsService: { searchClients } as ToolContext['services']['clientsService'],
        documentsService: {} as ToolContext['services']['documentsService'],
        shareLinksService: {} as ToolContext['services']['shareLinksService'],
        articlesService: {} as ToolContext['services']['articlesService'],
      },
    };
  }

  it('calls clientsService.searchClients with the active companyId and an empty query when none is given', async () => {
    const searchClients = vi.fn<SearchClients>().mockResolvedValue([]);
    const ctx = buildContext(searchClients);

    await listClientsTool.handler(ctx, {});

    expect(searchClients).toHaveBeenCalledWith('company1', '');
  });

  it('forwards a provided query', async () => {
    const searchClients = vi.fn<SearchClients>().mockResolvedValue([]);
    const ctx = buildContext(searchClients);

    await listClientsTool.handler(ctx, { query: 'Acme' });

    expect(searchClients).toHaveBeenCalledWith('company1', 'Acme');
  });

  it('maps clients to a compact disambiguation-friendly summary', async () => {
    const clientDefaults = {
      companyId: 'company1',
      description: null,
      foundedAt: null,
      address: null,
      addressLine2: null,
      postalCode: null,
      state: null,
      countryCode: 'JP',
      language: null,
      currency: null,
      vatRegistered: true,
      kind: 'BUSINESS',
      isSupplier: false,
      salutation: 'Mr',
      sex: 'other',
      title: 'Doctor',
      isActive: true,
      contacts: [],
      customFields: null,
    } satisfies Partial<SearchResults[number]>;
    const identifierDefaults = {
      clientId: 'c1',
      companyId: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      validationStatus: null,
      validatedAt: null,
      validationSource: null,
    };
    const clients = [
      {
        ...clientDefaults,
        id: 'c1',
        name: 'Acme Corp',
        type: 'COMPANY',
        partyIdentifiers: [
          { ...identifierDefaults, id: 'id1', scheme: 'LEGAL_ID', value: '1234567890123' },
          { ...identifierDefaults, id: 'id2', scheme: 'VAT', value: 'T1234567890123' },
        ],
        contactFirstname: null,
        contactLastname: null,
        contactEmail: 'a@acme.test',
        contactPhone: null,
        city: 'Tokyo',
        country: 'Japan',
      },
      {
        ...clientDefaults,
        id: 'c2',
        name: '',
        type: 'INDIVIDUAL',
        partyIdentifiers: [],
        contactFirstname: 'Thomas',
        contactLastname: 'Dupont',
        contactEmail: null,
        contactPhone: '0102030405',
        city: null,
        country: 'Japan',
      },
    ] satisfies SearchResults;
    const searchClients = vi.fn<SearchClients>().mockResolvedValue(clients);
    const ctx = buildContext(searchClients);

    const result = await listClientsTool.handler(ctx, { query: 'Th' });

    expect(result.content).toEqual([{ type: 'text', text: '2 client(s) found.' }]);
    expect(z.object(listClientsTool.outputSchema!).parse(result.structuredContent)).toEqual({
      clients: [
        {
          id: 'c1',
          name: 'Acme Corp',
          type: 'COMPANY',
          legalId: '1234567890123',
          VAT: 'T1234567890123',
          contactFirstname: null,
          contactLastname: null,
          contactEmail: 'a@acme.test',
          contactPhone: null,
          city: 'Tokyo',
          country: 'Japan',
        },
        {
          id: 'c2',
          name: '',
          type: 'INDIVIDUAL',
          legalId: null,
          VAT: null,
          contactFirstname: 'Thomas',
          contactLastname: 'Dupont',
          contactEmail: null,
          contactPhone: '0102030405',
          city: null,
          country: 'Japan',
        },
      ],
    });
  });
});
