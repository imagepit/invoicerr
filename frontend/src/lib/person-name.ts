interface PersonName {
  firstName?: string | null
  lastName?: string | null
  countryCode?: string | null
}

export function individualClientName({ firstName, lastName, countryCode }: PersonName): string {
  const parts = countryCode?.trim().toUpperCase() === "JP" ? [lastName, firstName] : [firstName, lastName]
  return parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ")
}
