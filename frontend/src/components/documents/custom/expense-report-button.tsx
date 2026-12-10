import { Download } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { registerDocumentCustomComponent } from "@/components/documents/custom-slots"
import { Button } from "@/components/ui/button"
import { ExpenseReportDialog } from "./expense-report-dialog"

function ExpenseReportButton() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <ExpenseReportDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" variant="outline" dataCy="expense-report-button">
          <Download aria-hidden="true" />
          {t("expenseReport.button")}
        </Button>
      }
    />
  )
}

registerDocumentCustomComponent("expense", "list-header-extra", ExpenseReportButton)
