---
title: Archives of original files
---

When you register or update a received invoice or save an expense with an attachment, Invoicerr keeps a copy of the uploaded file. Each archive records the transaction date, amount, currency, supplier or expense description, and original filename. Saving the same file with the same index fields keeps one entry. Replacing the file or editing an index field creates a new entry and preserves the earlier version.

When Invoicerr assigns a number to an invoice or credit note, it archives the rendered PDF with the company's PDF signature if configured. Downloads and public share links use the archived PDF when available. A successful delivery's PDF takes precedence. If the delivery archive contains only a structured artifact, the PDF endpoint renders a fresh PDF.

## Retention

Invoicerr applies the active company's country rules. It calculates retention from the issue date for received invoices and issued documents, and from the expense date for receipts. An undated Japanese received invoice has an empty retention deadline. The archived date and the basis for the calculation appear in the archive details.

Deleting a received invoice or expense leaves its original files and index entries available to the company. **Reset company data** is blocked while any archive has an unexpired retention deadline, including entries for deleted documents. Once the reset is allowed and confirmed, it removes the company's archive records and files.

## Find and check archived originals

Open a saved document's details to see its archive entries and verify their integrity. After deleting the document, use the company archive API with the same active company.

| Request | Result |
| --- | --- |
| `GET /api/documents/archives?typeId=received-invoice` | Lists archives in newest-first order, including deleted documents. Use `expense` for receipts. Each entry has `sourceDocumentId`, `sourceTypeId`, `documentExists`, and any saved `indexSnapshot`. |
| `GET /api/documents/archives/{archiveId}/original` | Downloads the first file in the entry. |
| `POST /api/documents/archives/{archiveId}/verify` | Recalculates the hashes of the stored bytes. Returns `intact` if they match or `corrupted` with details if a file is missing or different. |

Filter by archive date with `from` and `to` as ISO dates or timestamps with a time zone. A date includes the entire UTC day. Set `includeDeleted=false` to list entries whose documents still exist. Use `limit` and `offset` for pagination. The default page contains 100 entries and the maximum is 500. API keys need read access to the source document type.
