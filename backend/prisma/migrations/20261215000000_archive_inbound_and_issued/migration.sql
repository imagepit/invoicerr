ALTER TYPE "DocumentArchiveKind" ADD VALUE 'INBOUND_ORIGINAL';
ALTER TYPE "DocumentArchiveKind" ADD VALUE 'ISSUED_SNAPSHOT';

ALTER TABLE "DocumentArchive"
    ADD COLUMN "sourceDocumentId" TEXT,
    ADD COLUMN "sourceTypeId" TEXT,
    ADD COLUMN "indexSnapshot" JSONB,
    ADD COLUMN "inboundKey" TEXT;

UPDATE "DocumentArchive" AS archive
SET "sourceDocumentId" = archive."documentId", "sourceTypeId" = document."typeId"
FROM "DocumentInstance" AS document
WHERE document."id" = archive."documentId";

ALTER TABLE "DocumentArchive"
    ALTER COLUMN "sourceDocumentId" SET NOT NULL,
    ALTER COLUMN "sourceTypeId" SET NOT NULL,
    ALTER COLUMN "documentId" DROP NOT NULL,
    DROP CONSTRAINT "DocumentArchive_documentId_fkey",
    ADD CONSTRAINT "DocumentArchive_documentId_fkey"
        FOREIGN KEY ("documentId") REFERENCES "DocumentInstance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "DocumentArchive_inboundKey_key" ON "DocumentArchive"("inboundKey");
CREATE INDEX "DocumentArchive_companyId_sourceDocumentId_idx" ON "DocumentArchive"("companyId", "sourceDocumentId");
CREATE INDEX "DocumentArchive_companyId_sourceTypeId_archivedAt_idx" ON "DocumentArchive"("companyId", "sourceTypeId", "archivedAt");
