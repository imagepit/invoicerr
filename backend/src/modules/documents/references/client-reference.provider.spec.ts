import { buildClientReferenceProvider } from './client-reference.provider';

it.each([
  ['INDIVIDUAL', 'JP', '見本 花子'],
  ['INDIVIDUAL', 'FR', '花子 見本'],
  ['COMPANY', 'JP', 'Example Co'],
])('resolves and lists a %s in %s', async (type, countryCode, label) => {
  const client = {
    id: 'client-1',
    name: 'Example Co',
    type,
    country: '',
    countryCode,
    contactFirstname: '花子',
    contactLastname: '見本',
  };
  const provider = buildClientReferenceProvider({
    searchClients: async () => [client],
    getClientById: async () => client,
  });
  const option = { id: client.id, label };
  expect(await provider.search('company-1', '')).toEqual([option]);
  expect(await provider.resolve('company-1', client.id)).toEqual(option);
});
