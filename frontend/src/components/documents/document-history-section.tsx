import { replaceEqualDeep } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useDocumentHistory } from "@/hooks/queries/use-document-types"
import { formatDateTime } from "@/lib/format"
import { SectionCard } from "./section-card"
import type { DocumentChangeLog, DocumentTypeDescriptor } from "./types"

function differences(entry: DocumentChangeLog, descriptor: DocumentTypeDescriptor, statusLabel: string) {
  const { before, after } = entry
  const rows = []
  if (before.status !== after?.status)
    rows.push({ key: "status", label: statusLabel, old: before.status, next: after?.status })
  for (const key of new Set([...Object.keys(before.data), ...Object.keys(after?.data ?? {})])) {
    const old = before.data[key],
      next = after?.data[key]
    // JSON values can come back with different object key order. Keep arrays and objects whole.
    if (replaceEqualDeep(old, next) === old) continue
    rows.push({
      key: `data.${key}`,
      label: descriptor.fields.find((field) => field.key === key)?.label ?? key,
      old,
      next,
    })
  }
  return rows
}

export function DocumentHistorySection({
  descriptor,
  documentId,
}: {
  descriptor: DocumentTypeDescriptor
  documentId: string
}) {
  const { t } = useTranslation()
  const { data } = useDocumentHistory(descriptor.id, documentId)
  if (!data?.length) return null
  const value = (v: unknown) =>
    v === undefined ? t("documents.history.empty") : typeof v === "string" && v ? v : JSON.stringify(v)
  return (
    <SectionCard title={t("documents.history.title")} dataCy="document-history-section">
      <ol className="-my-3 divide-y">
        {data.map((entry) => (
          <li key={entry.id} className="space-y-2 py-4 text-sm [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <strong>
                {entry.action === "delete" ? t("documents.history.delete") : t("documents.history.update")}
              </strong>
              <time className="text-xs text-muted-foreground" dateTime={entry.createdAt}>
                {formatDateTime(entry.createdAt)}
              </time>
              <span>
                {entry.actorName || entry.actorEmail || entry.actorId}
                {entry.actorType === "apiKey" && ` (${t("documents.history.apiKey")})`}
              </span>
            </div>
            {entry.reason && (
              <p className="whitespace-pre-wrap">
                <span className="text-muted-foreground">{t("documents.history.reason")} </span>
                {entry.reason}
              </p>
            )}
            <table className="w-full table-fixed text-start text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  {[
                    t("documents.history.field"),
                    t("documents.history.before"),
                    t("documents.history.after"),
                  ].map((label) => (
                    <th key={label} scope="col" className="pb-1 text-start font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {differences(entry, descriptor, t("documents.history.status")).map((row) => (
                  <tr className="border-t align-top" key={row.key}>
                    <th scope="row" className="py-1 pe-2 text-start font-medium">
                      {row.label}
                    </th>
                    <td className="whitespace-pre-wrap py-1 pe-2 text-muted-foreground">{value(row.old)}</td>
                    <td className="whitespace-pre-wrap py-1">{value(row.next)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </li>
        ))}
      </ol>
    </SectionCard>
  )
}
