import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../../prisma/generated/prisma/client';
import type { RetentionSummary } from '../documents/archive/company-storage-erasure';
import prisma from '@/prisma/prisma.service';

// Count protected archive objects across tenants, including pending erasures from older versions.
export async function instanceRetention(db: Prisma.TransactionClient): Promise<RetentionSummary> {
  const retentionUntil = { gt: new Date() };
  const [archives, pending] = await Promise.all([
    db.documentArchive.aggregate({ where: { retentionUntil }, _count: true, _max: { retentionUntil: true } }),
    db.pendingStorageErasure.aggregate({
      where: { retentionUntil, erasedAt: null },
      _count: true,
      _max: { retentionUntil: true },
    }),
  ]);
  const latest = Math.max(
    archives._max.retentionUntil?.getTime() ?? 0,
    pending._max.retentionUntil?.getTime() ?? 0,
  );
  return {
    retainedDocuments: archives._count + pending._count,
    retentionUntil: latest ? new Date(latest).toISOString() : null,
  };
}

export interface InstancePreflightView extends RetentionSummary {
  companies: number;
  users: number;
  documents: number;
}

/**
 * `GET /instance/danger/preflight` — the one thing the reset screen needs before it even shows the
 * "RESET INSTANCE" flow: a quick, honest snapshot of how much is about to disappear. Deliberately
 * only totals and a deadline, never a full company/user listing — an instance operator on a real multi-tenant
 * deployment could be looking at hundreds of companies, and this route exists to answer "is this
 * really the right moment", never to browse tenant data an operator normally has no reason to see.
 *
 * This is ALSO the frontend's only signal that the whole feature exists on this deployment at all —
 * `InstanceOperatorGuard` sits in front of this route exactly like every other one on this
 * controller, so a non-200 here (404 in SaaS, 403 for anyone not on `INSTANCE_OPERATOR_EMAILS`) is
 * what makes `instance-reset.section.tsx` render nothing.
 */
@Injectable()
export class InstancePreflightService {
  async getPreflight(): Promise<InstancePreflightView> {
    const [companies, users, documents, retention] = await Promise.all([
      prisma.company.count(),
      prisma.user.count(),
      prisma.documentInstance.count(),
      instanceRetention(prisma),
    ]);
    return { companies, users, documents, ...retention };
  }
}
