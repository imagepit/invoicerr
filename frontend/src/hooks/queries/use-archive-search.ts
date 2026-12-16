import { useMutation } from "@tanstack/react-query"
import { useApiQuery } from "@/hooks/use-api-query"
import { downloadBlob, fetchBlob } from "@/lib/download"
import { queryKeys } from "@/lib/query-keys"

export interface ArchiveItem {
  id: string
  typeId: "invoice" | "received-invoice" | "expense"
  kind: "ISSUED_SNAPSHOT" | "DELIVERY" | "IMPORT_ORIGINAL" | "INBOUND_ORIGINAL"
  transactionDate: string | null
  amount: string | null
  currency: string | null
  counterparty: string | null
  alias: string | null
  documentNumber: string | null
  archivedAt: string
  deleted: boolean
  fileNames: string[]
}

const base = "/api/documents/archives"
export function useArchiveSearch(filters: string, page: number) {
  const query = new URLSearchParams(filters)
  query.set("page", String(page))
  return useApiQuery<{ items: ArchiveItem[]; total: number; pageSize: number; page: number }>(
    queryKeys.documents.archiveSearch(query.toString()),
    `${base}/search?${query}`,
    { retry: false },
  )
}

export function useArchiveDownload() {
  return useMutation({
    mutationFn: async (request: { filters: string; filename: string } | { item: ArchiveItem }) => {
      if ("item" in request) {
        const { item } = request
        downloadBlob(await fetchBlob(`${base}/${item.id}/original`), item.fileNames[0])
      } else {
        downloadBlob(await fetchBlob(`${base}/search/export?${request.filters}`), request.filename)
      }
    },
  })
}
