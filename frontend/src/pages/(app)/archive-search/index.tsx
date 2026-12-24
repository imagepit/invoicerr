import { Download, Search } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { FieldLabel } from "@/components/ui/field-help"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useArchiveDownload, useArchiveSearch } from "@/hooks/queries"
import { ApiError } from "@/hooks/use-api-query"
import { usePageHeader } from "@/hooks/use-page-header"
import { currencies } from "@/lib/constants/currencies"

const selectStyle = "h-[42px] w-full rounded-md border border-input bg-card px-3 text-sm focus-field"
const empty = {
  typeId: "",
  dateFrom: "",
  dateTo: "",
  amountMin: "",
  amountMax: "",
  currency: "",
  counterparty: "",
}

function serialize(values: typeof empty) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) if (value.trim()) params.set(key, value.trim())
  return params.toString()
}

export default function ArchiveSearchPage() {
  const { t, i18n } = useTranslation()
  usePageHeader(t("archiveSearch.title"))
  const [draft, setDraft] = useState(empty)
  const [filters, setFilters] = useState("")
  const [page, setPage] = useState(1)
  const { data, error, isLoading, refetch } = useArchiveSearch(filters, page)
  const download = useArchiveDownload()
  const dirty = serialize(draft) !== filters
  const types = {
    invoice: t("archiveSearch.invoice"),
    "received-invoice": t("archiveSearch.received"),
    expense: t("archiveSearch.expense"),
  }
  const kinds = {
    ISSUED_SNAPSHOT: t("archiveSearch.issued"),
    DELIVERY: t("archiveSearch.delivery"),
    IMPORT_ORIGINAL: t("archiveSearch.imported"),
    INBOUND_ORIGINAL: t("archiveSearch.inbound"),
  }
  const labels = {
    typeId: t("archiveSearch.type"),
    dateFrom: t("archiveSearch.dateFrom"),
    dateTo: t("archiveSearch.dateTo"),
    amountMin: t("archiveSearch.amountMin"),
    amountMax: t("archiveSearch.amountMax"),
    currency: t("archiveSearch.currency"),
    counterparty: t("archiveSearch.counterparty"),
  }
  function apply(next: typeof empty) {
    const query = serialize(next)
    if (query === filters && page === 1) void refetch()
    setPage(1)
    setFilters(query)
    download.reset()
  }
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0
  return (
    <div className="page-content space-y-6" data-cy="archive-search">
      <form
        className="rounded-xl border bg-card p-5 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault()
          apply(draft)
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(
            ["typeId", "counterparty", "dateFrom", "dateTo", "amountMin", "amountMax", "currency"] as const
          ).map((key) => {
            const control = {
              id: key,
              name: key,
              value: draft[key],
              onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
                setDraft({ ...draft, [key]: e.target.value }),
            }
            const money = key === "amountMin" || key === "amountMax"
            const required = key === "currency" && !!(draft.amountMin || draft.amountMax)
            return (
              <div className="min-w-0 space-y-2" key={key}>
                <FieldLabel htmlFor={key} required={required}>
                  {labels[key]}
                </FieldLabel>
                {key === "typeId" ? (
                  <select {...control} className={selectStyle}>
                    <option value="">{t("archiveSearch.allTypes")}</option>
                    {Object.entries(types).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                ) : key === "currency" ? (
                  <select {...control} className={selectStyle} required={required}>
                    <option value="">{t("archiveSearch.allCurrencies")}</option>
                    {Object.keys(currencies).map((code) => (
                      <option key={code}>{code}</option>
                    ))}
                  </select>
                ) : (
                  <Input
                    {...control}
                    type={key.startsWith("date") ? "date" : "text"}
                    inputMode={money ? "decimal" : undefined}
                    maxLength={money ? 22 : 500}
                  />
                )}
              </div>
            )
          })}
          <div className="flex items-end justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDraft(empty)
                apply(empty)
              }}
            >
              {t("archiveSearch.reset")}
            </Button>
            <Button type="submit" data-cy="archive-submit">
              <Search />
              {t("archiveSearch.search")}
            </Button>
          </div>
        </div>
      </form>
      {isLoading && <p role="status">{t("archiveSearch.loading")}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error instanceof ApiError && error.status === 400
            ? t("archiveSearch.invalid")
            : t("archiveSearch.error")}
        </p>
      )}
      {download.isError && (
        <p role="alert" className="text-destructive">
          {t("archiveSearch.downloadError")}
        </p>
      )}
      {data && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold" aria-live="polite">
              {t("archiveSearch.total", { count: data.total })}
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-muted-foreground text-sm">{t("archiveSearch.limit")}</span>
              <Button
                data-cy="archive-export"
                variant="outline"
                disabled={dirty || !data.total || download.isPending}
                onClick={() => download.mutate({ filters, filename: `${t("archiveSearch.title")}.zip` })}
              >
                <Download />
                {download.isPending && download.variables && "filters" in download.variables
                  ? t("archiveSearch.exporting")
                  : t("archiveSearch.export")}
              </Button>
            </div>
          </div>
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead>{t("archiveSearch.date")}</TableHead>
                  <TableHead className="text-right">{t("archiveSearch.amount")}</TableHead>
                  <TableHead>{t("archiveSearch.counterparty")}</TableHead>
                  <TableHead>{t("archiveSearch.type")}</TableHead>
                  <TableHead>{t("archiveSearch.kind")}</TableHead>
                  <TableHead>{t("archiveSearch.number")}</TableHead>
                  <TableHead>{t("archiveSearch.filename")}</TableHead>
                  <TableHead>{t("archiveSearch.archived")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={item.id} data-cy="archive-result">
                    <TableCell>{item.transactionDate ?? "—"}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {item.amount ?? "—"} {item.currency}
                    </TableCell>
                    <TableCell className="max-w-60 whitespace-normal break-words">
                      {item.counterparty ?? "—"}
                      {item.alias && <div className="text-xs text-muted-foreground">{item.alias}</div>}
                    </TableCell>
                    <TableCell>
                      {types[item.typeId]}
                      {item.deleted && (
                        <div className="text-xs text-destructive">{t("archiveSearch.deleted")}</div>
                      )}
                    </TableCell>
                    <TableCell>{kinds[item.kind]}</TableCell>
                    <TableCell>{item.documentNumber ?? "—"}</TableCell>
                    <TableCell>
                      <button
                        type="button"
                        className="flex max-w-48 items-center gap-1 text-primary underline underline-offset-4 disabled:opacity-50"
                        disabled={download.isPending}
                        onClick={() => download.mutate({ item })}
                      >
                        <Download className="size-4 shrink-0" />
                        <span className="truncate" title={item.fileNames[0]}>
                          {item.fileNames[0]}
                        </span>
                      </button>
                      {item.fileNames.slice(1).map((name) => (
                        <div key={name}>{name}</div>
                      ))}
                    </TableCell>
                    <TableCell className="text-xs">
                      {new Date(item.archivedAt).toLocaleString(i18n.language)}
                    </TableCell>
                  </TableRow>
                ))}
                {!data.items.length && (
                  <TableRow>
                    <TableCell colSpan={8} className="py-10 text-center">
                      {t("archiveSearch.empty")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          {(pages > 1 || page > 1) && (
            <div className="flex items-center justify-end gap-3">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                {t("archiveSearch.previous")}
              </Button>
              <span>
                {page} / {pages}
              </span>
              <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                {t("archiveSearch.next")}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
