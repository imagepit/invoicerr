import { render, screen } from "@testing-library/react"
import { it, expect, vi } from "vitest"
import { useDocumentHistory } from "@/hooks/queries/use-document-types"
import { DocumentHistorySection } from "./document-history-section"
import type { DocumentTypeDescriptor } from "./types"

vi.mock("@/hooks/queries/use-document-types", () => ({ useDocumentHistory: vi.fn() }))
const descriptor = { id: "expense", fields: [{ key: "amount", label: "Total" }] } as DocumentTypeDescriptor
it("hides an empty history", () => {
  vi.mocked(useDocumentHistory).mockReturnValue({ data: [] } as never)
  const { container } = render(<DocumentHistorySection descriptor={descriptor} documentId="doc" />)
  expect(container).toBeEmptyDOMElement()
})
it("shows the actor, reason, status and changed top-level fields only", () => {
  vi.mocked(useDocumentHistory).mockReturnValue({
    data: [
      {
        id: "1",
        actorName: "Import job",
        actorType: "apiKey",
        createdAt: "2026-12-01T00:00:00Z",
        action: "update",
        reason: "Receipt correction",
        before: { status: "old", data: { amount: 20, lines: [1], unchanged: { a: 1, b: 2 } } },
        after: { status: "new", data: { amount: 30, lines: [2], unchanged: { b: 2, a: 1 } } },
      },
    ],
  } as never)
  render(<DocumentHistorySection descriptor={descriptor} documentId="doc" />)
  for (const text of [
    "Import job",
    "Receipt correction",
    "Total",
    "20",
    "30",
    "lines",
    "[1]",
    "[2]",
    "old",
    "new",
  ])
    expect(screen.getByTestId("document-history-section")).toHaveTextContent(text)
  expect(screen.queryByText("unchanged")).toBeNull()
})
