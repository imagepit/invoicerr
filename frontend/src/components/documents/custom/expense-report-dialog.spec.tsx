import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "i18next"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { authClient } from "@/lib/auth"
import { downloadBlob, fetchBlob } from "@/lib/download"
import { jsonResponse } from "@/test/json-response"
import type { CompanyRole } from "@/types"
import { ExpenseReportDialog } from "./expense-report-dialog"

vi.mock("@/lib/auth", () => ({ authClient: { useSession: vi.fn() } }))
vi.mock("@/lib/download", () => ({ downloadBlob: vi.fn(), fetchBlob: vi.fn() }))

const fetchMock = vi.fn()

function openDialog(role: CompanyRole, name = { firstname: "Sample", lastname: "Staff" }) {
  vi.mocked(authClient.useSession).mockImplementation(() => ({
    data: Object.assign(
      {
        user: {
          id: "own-id",
          email: "own@example.test",
          name: "Example Self",
          ...name,
          emailVerified: true,
          twoFactorEnabled: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        session: {
          id: "session",
          userId: "own-id",
          token: "unused",
          expiresAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      { activeRole: role, activeCompanyId: "company" },
    ),
    isPending: false,
    isRefetching: false,
    error: null,
    refetch: vi.fn(),
  }))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <ExpenseReportDialog open onOpenChange={vi.fn()} />
    </QueryClientProvider>,
  )
}

describe("ExpenseReportDialog", () => {
  const pdf = new Blob(["%PDF"], { type: "application/pdf" })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.setSystemTime(new Date(2026, 0, 10, 12))
    vi.mocked(fetchBlob).mockResolvedValue(pdf)
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), "http://localhost").pathname
      if (path === "/api/companies/members") {
        return jsonResponse([{ userId: "staff-id", firstname: "Sample", lastname: "Staff", role: "MEMBER" }])
      }
      if (path === "/api/documents/expense-categories") {
        return jsonResponse([{ id: "cat-1", key: "travel", label: "Travel", archivedAt: null }])
      }
      throw new Error(`Unexpected fetch ${path}`)
    })
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await i18n.changeLanguage("en")
  })

  it("downloads the previous month for the signed-in MEMBER without fetching company members", async () => {
    openDialog("MEMBER")
    expect(screen.queryByRole("combobox", { name: /^Claimant/ })).toBeNull()
    expect(screen.getByLabelText(/^Start date/)).toHaveValue("2025-12-01")
    expect(screen.getByLabelText(/^End date/)).toHaveValue("2025-12-31")

    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }))

    await waitFor(() =>
      expect(downloadBlob).toHaveBeenCalledWith(pdf, "expense-report-2025-12-01-2025-12-31.pdf"),
    )
    expect(fetchBlob).toHaveBeenCalledWith(
      "/api/documents/expense-report/pdf?claimant=own-id&dateFrom=2025-12-01&dateTo=2025-12-31&generatedOn=2026-01-10",
    )
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/companies/members"))).toBe(false)
  })

  it("lets an ADMIN choose an applicant and a category from company data", async () => {
    openDialog("ADMIN")
    await screen.findByRole("option", { name: "Sample Staff" })
    await screen.findByRole("option", { name: "Travel" })
    fireEvent.change(screen.getByRole("combobox", { name: /^Claimant/ }), { target: { value: "staff-id" } })
    fireEvent.change(screen.getByRole("combobox", { name: "Category" }), { target: { value: "travel" } })
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }))

    await waitFor(() => expect(downloadBlob).toHaveBeenCalled())
    expect(fetchBlob).toHaveBeenCalledWith(
      "/api/documents/expense-report/pdf?claimant=staff-id&dateFrom=2025-12-01&dateTo=2025-12-31&generatedOn=2026-01-10&category=travel",
    )
  })

  it.each([
    ["ja", "申請者", "Staff Sample"],
    ["ja-JP", "申請者", "Staff Sample"],
    ["en", "Claimant", "Sample Staff"],
    ["en-GB", "Claimant", "Sample Staff"],
  ])("shows the claimant in the OWNER list in %s", async (language, label, name) => {
    await i18n.changeLanguage(language)
    openDialog("OWNER")
    expect(screen.getByRole("combobox", { name: new RegExp(`^${label}`) })).toBeInTheDocument()
    expect(await screen.findByRole("option", { name })).toBeInTheDocument()
  })

  it.each([
    ["ja", "申請者 Staff Sample"],
    ["ja-JP", "申請者 Staff Sample"],
    ["en", "Claimant Sample Staff"],
    ["en-GB", "Claimant Sample Staff"],
  ])("shows the signed-in MEMBER's name in %s", async (language, name) => {
    await i18n.changeLanguage(language)
    openDialog("MEMBER")
    expect(screen.getByRole("paragraph")).toHaveTextContent(name)
  })

  it("uses the session display name for a MEMBER whose given name and surname are empty", () => {
    openDialog("MEMBER", { firstname: "", lastname: "" })
    expect(screen.getByRole("paragraph")).toHaveTextContent("Claimant Example Self")
  })
})
