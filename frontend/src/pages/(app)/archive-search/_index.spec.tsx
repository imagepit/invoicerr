import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { downloadBlob } from "@/lib/download"
import ArchiveSearchPage from "./index"

vi.mock("@/hooks/use-page-header", () => ({ usePageHeader: vi.fn() }))
vi.mock("@/lib/download", async (original) => ({
  ...(await original<typeof import("@/lib/download")>()),
  downloadBlob: vi.fn(),
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function setup() {
  const request = vi.fn(async (url: string) => {
    if (!url.includes("/search?")) return new Response("bytes")
    const page = Number(new URL(url, "http://example.invalid").searchParams.get("page"))
    return Response.json({
      page,
      pageSize: 100,
      total: 101,
      items: [
        {
          id: "old",
          typeId: "expense",
          kind: "INBOUND_ORIGINAL",
          transactionDate: "2026-01-02",
          amount: "1200",
          currency: "JPY",
          counterparty: "Sample",
          deleted: true,
          archivedAt: "2026-02-04T00:00:00Z",
          fileNames: ["receipt.pdf"],
        },
      ],
    })
  })
  vi.stubGlobal("fetch", request)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ArchiveSearchPage />
    </QueryClientProvider>,
  )
  return request
}

it("downloads a deleted original by archive ID", async () => {
  const request = setup()
  expect(await screen.findByText("Deleted")).toBeInTheDocument()
  fireEvent.click(screen.getByText("receipt.pdf"))
  await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(expect.anything(), "receipt.pdf"))
  expect(request.mock.calls.at(-1)?.[0]).toContain("/archives/old/original")
})

it("applies decimal and name filters, resets pagination and exports the complete applied search", async () => {
  const request = setup()
  fireEvent.click(await screen.findByText("Next"))
  await screen.findByText("2 / 2")
  fireEvent.change(screen.getByLabelText("Minimum amount"), { target: { value: "12.30" } })
  expect(screen.getByTestId("archive-export")).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/Currency/), { target: { value: "EUR" } })
  fireEvent.change(screen.getByLabelText("Counterparty"), { target: { value: "A & B" } })
  fireEvent.click(screen.getByTestId("archive-submit"))
  await screen.findByText("1 / 2")
  const filters = "amountMin=12.30&currency=EUR&counterparty=A+%26+B"
  expect(request.mock.calls.at(-1)?.[0]).toContain(`/search?${filters}&page=1`)
  fireEvent.click(screen.getByTestId("archive-export"))
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain(`/search/export?${filters}`))
  expect(request.mock.calls.at(-1)?.[0]).not.toContain("page=")
})
