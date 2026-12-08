import { WebhookEvent } from '../../../../prisma/generated/prisma/client';
import { formatPayloadForEvent } from './event-formatters';

it.each([
  ['INDIVIDUAL', 'JP', '見本 花子'],
  ['INDIVIDUAL', 'FR', '花子 見本'],
  ['COMPANY', 'JP', 'Example Co'],
])('formats the %s heading for %s', (type, countryCode, expected) => {
  const client = {
    type,
    countryCode,
    name: 'Example Co',
    contactFirstname: '花子',
    contactLastname: '見本',
  };
  expect(formatPayloadForEvent(WebhookEvent.CLIENT_DELETED, { client })).toBe(`**${expected}**`);
});
