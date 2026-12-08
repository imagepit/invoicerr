import { type Mock, vi } from 'vitest';

import type { ClientsService } from '@/modules/clients/clients.service';
import { Currency } from '../../../../prisma/generated/prisma/client';

import { createClientTool } from './create-client.tool';
import { ToolContext } from './types';

// Adapted from the removed compliance engine's own `create_client.tool.spec.ts`
// (git tag `avant-refonte-documents`) — only the ToolContext.services shape changed.
describe('createClientTool', () => {
  type CreateClient = ClientsService['createClient'];

  function buildContext(createClient: Mock<CreateClient>): ToolContext {
    return {
      companyId: 'company1',
      scopes: ['clients:write'],
      baseUrl: 'http://localhost:4000',
      services: {
        clientsService: { createClient } as unknown as ToolContext['services']['clientsService'],
        documentsService: {} as ToolContext['services']['documentsService'],
        shareLinksService: {} as ToolContext['services']['shareLinksService'],
        articlesService: {} as ToolContext['services']['articlesService'],
      },
    };
  }

  it('creates the client as active regardless of input, scoped to the active company', async () => {
    const createClient = vi
      .fn<CreateClient>()
      .mockResolvedValue({ id: 'c1', name: 'Acme' } as Awaited<ReturnType<CreateClient>>);
    const ctx = buildContext(createClient);

    await createClientTool.handler(ctx, {
      name: 'Acme',
      address: '1 rue Test',
      postalCode: '75001',
      city: 'Paris',
      country: 'France',
      currency: Currency.EUR,
    });

    expect(createClient).toHaveBeenCalledWith(
      'company1',
      expect.objectContaining({
        name: 'Acme',
        isActive: true,
      }),
    );
  });

  it('returns the created client id and name as structured content', async () => {
    const createClient = vi
      .fn<CreateClient>()
      .mockResolvedValue({ id: 'c1', name: 'Acme' } as Awaited<ReturnType<CreateClient>>);
    const ctx = buildContext(createClient);

    const result = await createClientTool.handler(ctx, {
      name: 'Acme',
      address: '1 rue Test',
      postalCode: '75001',
      city: 'Paris',
      country: 'France',
      currency: Currency.EUR,
    });

    expect(result.structuredContent).toEqual({ id: 'c1', name: 'Acme' });
  });

  const japaneseClient = {
    name: 'Example Buyer',
    address: '1 Test Street',
    postalCode: '100-0001',
    city: 'Tokyo',
    country: 'Japan',
    currency: Currency.JPY,
  };

  it('passes trimmed identifiers and preserves an explicit country code', async () => {
    const createClient = vi
      .fn<CreateClient>()
      .mockResolvedValue({ id: 'c1', name: japaneseClient.name } as Awaited<ReturnType<CreateClient>>);

    await createClientTool.handler(buildContext(createClient), {
      ...japaneseClient,
      country: 'Unknown country name',
      countryCode: 'JP',
      legalId: ' 1234567890123 ',
      VAT: ' T1234567890123 ',
    });

    const dto = createClient.mock.calls[0][1];
    expect(dto).toMatchObject({
      countryCode: 'JP',
      identifiers: [
        { scheme: 'LEGAL_ID', value: '1234567890123' },
        { scheme: 'VAT', value: 'T1234567890123' },
      ],
    });
    expect(dto).not.toHaveProperty('legalId');
    expect(dto).not.toHaveProperty('VAT');
  });

  it.each([{}, { legalId: '  ', VAT: '\t' }])(
    'infers JP from Japan and omits identifiers for %j',
    async (identifiers) => {
      const createClient = vi
        .fn<CreateClient>()
        .mockResolvedValue({ id: 'c1', name: japaneseClient.name } as Awaited<ReturnType<CreateClient>>);

      await createClientTool.handler(buildContext(createClient), { ...japaneseClient, ...identifiers });

      const dto = createClient.mock.calls[0][1];
      expect(dto.countryCode).toBe('JP');
      expect(dto).not.toHaveProperty('identifiers');
    },
  );
});
