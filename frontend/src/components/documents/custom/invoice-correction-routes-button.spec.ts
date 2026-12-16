import { describe, expect, it } from "vitest"

import { creditNoteSeed, jpCorrectionSeed } from "./invoice-correction-routes-button"

describe("creditNoteSeed", () => {
  it("links the invoice and checks every original line", () => {
    expect(creditNoteSeed("inv-1", [{ id: "a" }, { id: "b" }])).toEqual({
      invoice: "inv-1",
      correctedLines: ["a", "b"],
    })
  })

  it("seeds an empty selection when the invoice has no rows", () => {
    expect(creditNoteSeed("inv-1", [])).toEqual({ invoice: "inv-1", correctedLines: [] })
  })
})

it("JP reissues declared data with original dates and without internal or imported metadata", () => {
  const dates = { issueDate: "2026-01-01", dueDate: "2026-01-31" }
  const data = {
    ...dates,
    "custom:ref": "A",
    correctsInvoiceId: "previous",
    __private: true,
    importTransmissionEvidence: true,
    lineTotalWarnings: [],
    undeclared: 1,
    lines: [{ description: "Work", $rowId: "old", __crossBorderCategory: "X" }],
  }
  const fields = Object.keys(data)
    .filter((key) => key !== "undeclared")
    .map((key) => ({
      key,
      fields:
        key === "lines" ? [{ key: "description", label: "Description", kind: "text" as const }] : undefined,
    }))
  expect(jpCorrectionSeed({ id: "current", data }, fields)).toEqual({
    ...dates,
    "custom:ref": "A",
    correctsInvoiceId: "current",
    lines: [{ description: "Work" }],
  })
})
