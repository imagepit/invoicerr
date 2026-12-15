CREATE TABLE "DocumentChangeLog" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "actorType" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "actorEmail" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentChangeLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DocumentChangeLog_companyId_documentId_createdAt_idx" ON "DocumentChangeLog"("companyId", "documentId", "createdAt");
CREATE INDEX "DocumentChangeLog_companyId_typeId_createdAt_idx" ON "DocumentChangeLog"("companyId", "typeId", "createdAt");
