import { describe, expect, it } from "vitest"

import { identifierFailsPattern } from "./identifier-rows"

const registration = { scheme: "VAT", pattern: "^T\\d{13}$" }
const none = new Map<string, string>()

describe("Japanese registration numbers after the shared identifier validation merge", () => {
  it("rejects a malformed new registration number in Japan", () => {
    expect(identifierFailsPattern(registration, "T123", none, "JP")).toBe(true)
  })

  it("accepts T followed by thirteen digits in Japan", () => {
    expect(identifierFailsPattern(registration, "T1234567890123", none, "JP")).toBe(false)
  })

  it("keeps an unchanged legacy registration editable", () => {
    expect(identifierFailsPattern(registration, "T123", new Map([["VAT", "T123"]]), "JP")).toBe(false)
  })

  it("continues to defer French VAT validation to its dedicated syntax check", () => {
    expect(identifierFailsPattern({ scheme: "VAT", pattern: "^X$" }, "FR123", none, "FR")).toBe(false)
  })
})
