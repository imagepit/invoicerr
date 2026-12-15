import { useId, useState } from "react"
import { FieldLabel } from "@/components/ui/field-help"
import { Textarea } from "@/components/ui/textarea"
import { useTranslation } from "react-i18next"

import { ConfirmationDialog } from "@/components/confirmation-dialog"

interface DocumentDeleteConfirmDialogProps {
  onCancel: () => void
  onConfirm: (reason?: string) => void
  requireReason: boolean
  loading: boolean
  dataCy: string
}

/** The confirmation every "delete" goes through, from a list row or from the record's own page. */
export function DocumentDeleteConfirmDialog({
  requireReason,
  onCancel,
  onConfirm,
  loading,
  dataCy,
}: Readonly<DocumentDeleteConfirmDialogProps>) {
  const { t } = useTranslation()
  const id = useId()
  const [reason, setReason] = useState("")
  const [invalid, setInvalid] = useState(false)
  return (
    <ConfirmationDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title={t("documents.form.deleteConfirmation.title")}
      description={t("documents.form.deleteConfirmation.description")}
      confirmLabel={t("documents.form.deleteConfirmation.confirm")}
      cancelLabel={t("documents.form.deleteConfirmation.cancel")}
      extraContent={
        requireReason && (
          <div className="space-y-2">
            <FieldLabel htmlFor={id} required>
              {t("documents.history.deletionReason")}
            </FieldLabel>
            <Textarea
              id={id}
              required
              value={reason}
              data-cy="document-delete-reason"
              aria-invalid={invalid}
              aria-describedby={invalid ? `${id}-error` : undefined}
              onChange={(e) => {
                setReason(e.target.value)
                setInvalid(false)
              }}
            />
            {invalid && (
              <p role="alert" className="text-sm text-destructive" id={`${id}-error`}>
                {t("documents.history.required")}
              </p>
            )}
          </div>
        )
      }
      onConfirm={() => {
        if (!requireReason) return onConfirm()
        if (!reason.trim()) return setInvalid(true)
        onConfirm(reason.trim())
      }}
      loading={loading}
      destructive
      dataCy={dataCy}
    />
  )
}
