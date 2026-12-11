import { type FormEvent, type ReactNode, useId, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { FieldLabel } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { useApiQuery } from "@/hooks/use-api-query"
import { useSessionUser } from "@/hooks/use-session-user"
import { isCompanyAdmin, useCompanies } from "@/hooks/queries/use-companies"
import { useExpenseCategories } from "@/hooks/queries/use-expense-categories"
import { authClient } from "@/lib/auth"
import { downloadBlob, fetchBlob } from "@/lib/download"
import type { CompanyMember } from "@/types"

interface ExpenseReportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  trigger?: ReactNode
}

function formatLocalDay(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-")
}

function previousMonth() {
  const now = new Date()
  return {
    dateFrom: formatLocalDay(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
    dateTo: formatLocalDay(new Date(now.getFullYear(), now.getMonth(), 0)),
  }
}

const selectClass =
  "h-[42px] w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm focus-field disabled:bg-sunken disabled:text-muted-foreground"

function ExpenseReportForm({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { activeCompanyId, activeRole } = useCompanies()
  const { data: session } = authClient.useSession()
  const { user } = useSessionUser()
  const isAdmin = isCompanyAdmin(activeRole)
  const members = useApiQuery<CompanyMember[]>(
    ["expense-report-members", activeCompanyId],
    "/api/companies/members",
    { enabled: isAdmin && Boolean(activeCompanyId) },
  )
  const categories = useExpenseCategories()
  const [{ dateFrom, dateTo }, setDates] = useState(previousMonth)
  const [selectedClaimant, setSelectedClaimant] = useState("")
  const [category, setCategory] = useState("")
  const [error, setError] = useState("")
  const [downloading, setDownloading] = useState(false)
  const claimant = isAdmin ? selectedClaimant : activeRole === "MEMBER" ? session?.user.id : undefined

  function claimantName({ firstname, lastname }: { firstname?: string; lastname?: string }) {
    const parts = i18n.resolvedLanguage === "ja" ? [lastname, firstname] : [firstname, lastname]
    return parts
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ")
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!claimant || !dateFrom || !dateTo || downloading) return
    if (dateFrom > dateTo) {
      setError(t("expenseReport.invalidDates"))
      return
    }
    setDownloading(true)
    setError("")
    const query = new URLSearchParams({ claimant, dateFrom, dateTo, generatedOn: formatLocalDay(new Date()) })
    if (category) query.set("category", category)
    try {
      const pdf = await fetchBlob(`/api/documents/expense-report/pdf?${query}`)
      downloadBlob(pdf, `expense-report-${dateFrom}-${dateTo}.pdf`)
      onClose()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("expenseReport.downloadError"))
    } finally {
      setDownloading(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={submit}>
      {isAdmin ? (
        <div className="grid gap-1.5">
          <FieldLabel htmlFor={`${id}-claimant`} required>
            {t("expenseReport.claimant")}
          </FieldLabel>
          <select
            id={`${id}-claimant`}
            className={selectClass}
            value={selectedClaimant}
            onChange={(event) => setSelectedClaimant(event.target.value)}
            data-cy="expense-report-claimant"
            disabled={members.isPending || members.isError || downloading}
            required
          >
            <option value="">{t("expenseReport.selectClaimant")}</option>
            {members.data?.map((member) => (
              <option key={member.userId} value={member.userId}>
                {claimantName(member) || member.email}
              </option>
            ))}
          </select>
          {members.isError && <p role="alert">{t("expenseReport.membersError")}</p>}
        </div>
      ) : (
        <p className="text-sm">
          <span className="font-medium">{t("expenseReport.claimant")} </span>
          {(user && claimantName(user)) || session?.user.name || session?.user.email}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <FieldLabel htmlFor={`${id}-from`} required>
            {t("expenseReport.dateFrom")}
          </FieldLabel>
          <Input
            id={`${id}-from`}
            type="date"
            value={dateFrom}
            onChange={(event) => setDates({ dateFrom: event.target.value, dateTo })}
            data-cy="expense-report-date-from"
            disabled={downloading}
            required
          />
        </div>
        <div className="grid gap-1.5">
          <FieldLabel htmlFor={`${id}-to`} required>
            {t("expenseReport.dateTo")}
          </FieldLabel>
          <Input
            id={`${id}-to`}
            type="date"
            value={dateTo}
            onChange={(event) => setDates({ dateFrom, dateTo: event.target.value })}
            data-cy="expense-report-date-to"
            disabled={downloading}
            required
          />
        </div>
      </div>
      <div className="grid gap-1.5">
        <FieldLabel htmlFor={`${id}-category`}>{t("expenseReport.category")}</FieldLabel>
        <select
          id={`${id}-category`}
          className={selectClass}
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          data-cy="expense-report-category"
          disabled={categories.isPending || categories.isError || downloading}
        >
          <option value="">{t("expenseReport.allCategories")}</option>
          {categories.data?.map((option) => (
            <option key={option.key} value={option.key}>
              {option.archivedAt
                ? t("expenseReport.archivedCategory", { label: option.label })
                : option.label}
            </option>
          ))}
        </select>
        {categories.isError && <p role="alert">{t("expenseReport.categoriesError")}</p>}
      </div>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="submit" disabled={!claimant} loading={downloading} dataCy="expense-report-download">
          {t("expenseReport.download")}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function ExpenseReportDialog({ open, onOpenChange, trigger }: ExpenseReportDialogProps) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent aria-describedby={undefined} dataCy="expense-report-dialog">
        <DialogHeader>
          <DialogTitle>{t("expenseReport.title")}</DialogTitle>
        </DialogHeader>
        <ExpenseReportForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
