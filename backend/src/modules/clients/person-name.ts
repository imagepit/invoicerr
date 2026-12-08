import { guessCountryCode } from '@/utils/country-name-to-iso';

interface PersonName {
  firstName?: string | null;
  lastName?: string | null;
  countryCode?: string | null;
  country?: string | null;
}

export function individualClientName({ firstName, lastName, countryCode, country }: PersonName): string {
  const code = countryCode?.trim().toUpperCase() || guessCountryCode(country);
  const parts = code === 'JP' ? [lastName, firstName] : [firstName, lastName];
  return parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ');
}

export function clientNameFromContact(client: PersonName & { type?: string; name?: string }): string {
  const contactName = individualClientName(client);
  return (client.type === 'INDIVIDUAL' ? contactName || client.name : client.name || contactName) || '';
}
