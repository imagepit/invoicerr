import { z } from 'zod';

import { ClientType, Currency } from '../../../../prisma/generated/prisma/client';
import { guessCountryCode } from '@/utils/country-name-to-iso';
import { hasScope } from '@/utils/scope-check';
import { ToolDescriptor } from './types';

const inputSchema = {
  name: z
    .string()
    .describe(
      'Client display name (company name, or leave empty for an individual and use contactFirstname/contactLastname instead)',
    ),
  address: z.string(),
  addressLine2: z.string().optional(),
  postalCode: z.string(),
  city: z.string(),
  state: z.string().optional(),
  country: z.string(),
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional()
    .describe('ISO 3166-1 alpha-2 country code (JP for Japan)'),
  currency: z.enum(Currency),
  type: z.enum(ClientType).optional(),
  description: z.string().optional(),
  legalId: z
    .string()
    .optional()
    .describe('Legal identification number (13 digits without a T prefix for a Japanese corporate number)'),
  VAT: z.string().optional().describe('VAT number (T followed by 13 digits in Japan, e.g. T1234567890123)'),
  foundedAt: z.iso.datetime().optional(),
  contactFirstname: z.string().optional(),
  contactLastname: z.string().optional(),
  contactEmail: z.string().optional(),
  contactPhone: z.string().optional(),
};

const outputSchema = {
  id: z.string(),
  name: z.string(),
};

// Reprised, unchanged in spirit, from the removed compliance engine's own `create_client` (git tag
// `avant-refonte-documents`) — a real business ENTITY, not a document type.
export const createClientTool: ToolDescriptor<typeof inputSchema> = {
  name: 'create_client',
  description:
    'Create a new client in the active company. ' +
    "Call list_clients first to check whether a client matching the user's request already exists — do not create a duplicate. " +
    'If list_clients returns an ambiguous or partial match, ask the user to confirm before creating a new record.',
  isRegistered: (scopes) => hasScope({ scopes }, 'clients:write'),
  inputSchema,
  outputSchema,
  handler: async (ctx, input) => {
    const { legalId, VAT, ...details } = input;
    const identifiers = [
      { scheme: 'LEGAL_ID', value: legalId?.trim() ?? '' },
      { scheme: 'VAT', value: VAT?.trim() ?? '' },
    ].filter(({ value }) => value !== '');

    const client = await ctx.services.clientsService.createClient(ctx.companyId, {
      ...details,
      countryCode: details.countryCode ?? guessCountryCode(details.country),
      ...(identifiers.length > 0 ? { identifiers } : {}),
      id: '', // ignored on create — required by the DTO type, not by the service
      isActive: true,
      foundedAt: input.foundedAt ? new Date(input.foundedAt) : undefined,
    });

    return {
      content: [{ type: 'text', text: `Client "${client.name}" created (id: ${client.id}).` }],
      structuredContent: { id: client.id, name: client.name },
    };
  },
};
