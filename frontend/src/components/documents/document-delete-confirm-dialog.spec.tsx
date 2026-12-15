import { fireEvent, render, screen } from "@testing-library/react"
import { it, expect, vi } from "vitest"
import { DocumentDeleteConfirmDialog } from "./document-delete-confirm-dialog"

it("requires nonempty text and submits the trimmed deletion reason", () => {
  const onConfirm = vi.fn()
  render(
    <DocumentDeleteConfirmDialog
      loading={false}
      requireReason
      dataCy="test"
      onCancel={vi.fn()}
      onConfirm={onConfirm}
    />,
  )
  const input = screen.getByRole("textbox")
  fireEvent.change(input, { target: { value: "  " } })
  fireEvent.click(screen.getByTestId("test-confirm"))
  expect(screen.getByRole("alert")).toBeInTheDocument()
  expect(onConfirm).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: "  duplicate  " } })
  fireEvent.click(screen.getByTestId("test-confirm"))
  expect(onConfirm).toHaveBeenCalledWith("duplicate")
})
it("keeps the simple confirmation for other types", () => {
  const onConfirm = vi.fn()
  render(
    <DocumentDeleteConfirmDialog
      loading={false}
      requireReason={false}
      dataCy="test"
      onCancel={vi.fn()}
      onConfirm={onConfirm}
    />,
  )
  expect(screen.queryByRole("textbox")).toBeNull()
  fireEvent.click(screen.getByTestId("test-confirm"))
  expect(onConfirm).toHaveBeenCalledWith()
})
