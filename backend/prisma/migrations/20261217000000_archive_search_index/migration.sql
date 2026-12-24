ALTER TABLE "DocumentArchive"
  ADD COLUMN "indexTransactionDate" DATE,
  ADD COLUMN "indexAmount" DECIMAL(20,4),
  ADD COLUMN "indexCurrency" TEXT,
  ADD COLUMN "indexCounterparty" TEXT,
  ADD COLUMN "indexCounterpartyAlias" TEXT,
  ADD COLUMN "indexDocumentNumber" TEXT;

-- Legacy drafts can contain an invalid date. Keep the rest of that snapshot searchable.
CREATE FUNCTION pg_temp.archive_date(value text) RETURNS date LANGUAGE plpgsql AS $$
BEGIN
  IF value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}($|T)' THEN
    RETURN left(value, 10)::date;
  END IF;
  RETURN NULL;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN NULL;
END;
$$;

WITH originals AS (
  SELECT a.id, a."indexSnapshot" AS snapshot,
         COALESCE(a."sourceTypeId", d."typeId") AS source,
         d.data->>'supplierNumber' AS number
  FROM "DocumentArchive" a
  LEFT JOIN "DocumentInstance" d ON d.id = a."documentId" AND d."companyId" = a."companyId"
  WHERE a.kind = 'INBOUND_ORIGINAL'
)
UPDATE "DocumentArchive" a SET
  "indexTransactionDate" = pg_temp.archive_date(snapshot->>'transactionDate'),
  "indexAmount" = CASE WHEN jsonb_typeof(snapshot->'amount') = 'number'
    THEN CASE WHEN abs(round((snapshot->>'amount')::numeric, 4)) < 1e16 THEN (snapshot->>'amount')::numeric END END,
  "indexCurrency" = snapshot->>'currency',
  -- For expenses the old counterparty was a description, not a payee.
  "indexCounterparty" = CASE WHEN source = 'received-invoice' THEN snapshot->>'counterparty' END,
  "indexDocumentNumber" = CASE WHEN source = 'received-invoice' THEN number END
FROM originals WHERE a.id = originals.id;

CREATE INDEX "DocumentArchive_companyId_indexTransactionDate_idx" ON "DocumentArchive"("companyId", "indexTransactionDate");
CREATE INDEX "DocumentArchive_companyId_indexCurrency_indexAmount_idx" ON "DocumentArchive"("companyId", "indexCurrency", "indexAmount");
