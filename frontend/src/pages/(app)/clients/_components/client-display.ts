import { individualClientName } from "@/lib/person-name"
import type { Client } from "@/types"

/** The one name a client is shown under everywhere on these screens: an individual by their
 *  contact's first + last name, a company by its registered name. */
type ClientDisplayFields = Partial<
  Pick<Client, "type" | "name" | "contactFirstname" | "contactLastname" | "countryCode">
>

export function clientDisplayName(client: ClientDisplayFields | null | undefined): string {
  if (!client) return ""
  const full = individualClientName({
    firstName: client.contactFirstname,
    lastName: client.contactLastname,
    countryCode: client.countryCode,
  })
  return client.type === "INDIVIDUAL" ? full || client.name || "" : client.name || full
}
