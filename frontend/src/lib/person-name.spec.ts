import { describe, expect, it } from "vitest"
import { individualClientName } from "./person-name"

describe("individualClientName", () => {
  it.each([
    ["JP", "見本 花子"],
    ["jp", "見本 花子"],
    ["FR", "花子 見本"],
    [undefined, "花子 見本"],
  ])("formats country code %s as %s", (countryCode, expected) => {
    expect(individualClientName({ firstName: "花子", lastName: "見本", countryCode })).toBe(expected)
  })
})
