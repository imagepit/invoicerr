import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '../../../../prisma/generated/prisma/client';
import { logger } from '@/logger/logger.service';
import prisma from '@/prisma/prisma.service';
import { resolveCompanyCountryCode } from '../country-policy/country-policy';
import type { DocumentSettlement } from '../settlement/compute-settlement';
import { sumPaidMinorByDocument } from '../settlement/payments';

// A failed delivery still owns its number and can be retried. Only a completed
// issuance replaces the original. This is independent of revenue recognition.
export const JP_CORRECTABLE_STATUSES = ['validated', 'sent', 'imported'];
const EFFECTIVE = JP_CORRECTABLE_STATUSES;
const RESERVED = [...EFFECTIVE, 'sending', 'send_failed'];
type Replacement = NonNullable<DocumentSettlement['supersededBy']>;
type Tx = Prisma.TransactionClient;

export async function resolveSupersedingInvoices(
  companyId: string,
  invoiceIds: string[],
  countryCode?: string,
  db: Tx = prisma,
): Promise<Map<string, Replacement>> {
  const result = new Map<string, Replacement>();
  if (!invoiceIds.length || (countryCode ?? (await resolveCompanyCountryCode(companyId))) !== 'JP')
    return result;

  // Bind one array even for an unbounded export. Fetch only the reference and
  // the two fields shown by the badge, never all the company's invoice JSON.
  const rows = await db.$queryRaw<(Replacement & { original: string })[]>`
    SELECT data->>'correctsInvoiceId' AS original, id AS "invoiceId", "displayNumber"
    FROM "DocumentInstance"
    WHERE "companyId" = ${companyId} AND "typeId" = 'invoice'
      AND status = ANY(${EFFECTIVE}::text[])
      AND data->>'correctsInvoiceId' <> ''
      AND data->>'correctsInvoiceId' = ANY(${invoiceIds}::text[])
    ORDER BY number DESC NULLS LAST, "createdAt" DESC, id DESC`;
  for (const { original, invoiceId, displayNumber } of rows) {
    if (result.has(original)) {
      logger.warn('Multiple issued corrections for one Japanese invoice', {
        category: 'documents',
        details: { companyId, original, invoiceId },
      });
      continue;
    }
    result.set(original, { invoiceId, displayNumber });
  }
  return result;
}

async function lockOriginal(tx: Tx, companyId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "DocumentInstance"
    WHERE "companyId" = ${companyId} AND "typeId" = 'invoice' AND id = ${id} FOR UPDATE`;
}

export async function assertJpCorrectionAllowed(
  companyId: string,
  data: Record<string, unknown>,
  selfId?: string,
  tx?: Tx,
) {
  const id = data.correctsInvoiceId;
  if (!id || (await resolveCompanyCountryCode(companyId, tx)) !== 'JP') return;
  if (typeof id !== 'string' || id === selfId)
    throw new BadRequestException('修正元には別の請求書を指定してください。');

  // The lock and the subsequent reads must be separate statements: at READ
  // COMMITTED the waiting issuer then sees the winner's new status.
  if (tx) await lockOriginal(tx, companyId, id);
  const db = tx ?? prisma;
  const original = await db.documentInstance.findFirst({
    where: { companyId, typeId: 'invoice', id },
    select: { status: true },
  });
  if (!original) throw new BadRequestException('修正元の請求書が見つかりません。');
  if (!JP_CORRECTABLE_STATUSES.includes(original.status))
    throw new ConflictException('発行済みの請求書だけを修正できます。');
  if (((await sumPaidMinorByDocument(companyId, [id], db)).get(id) ?? 0) > 0) {
    throw new ConflictException('入金記録のある請求書は修正できません。');
  }
  const credit = await db.documentInstance.findFirst({
    where: {
      companyId,
      typeId: 'credit-note',
      status: { in: ['sending', 'sent'] },
      data: { path: ['invoice'], equals: id },
    },
    select: { status: true },
  });
  // Once delivery is queued we cannot safely race the external transport.
  if (credit)
    throw new ConflictException(
      credit.status === 'sent'
        ? '送付済みのクレジットノートがある請求書は修正できません。'
        : 'クレジットノートの送付中です。送付結果を確認してください。',
    );
  const other = await db.documentInstance.findFirst({
    where: {
      companyId,
      typeId: 'invoice',
      id: selfId ? { not: selfId } : undefined,
      status: { in: RESERVED },
      data: { path: ['correctsInvoiceId'], equals: id },
    },
    select: { id: true },
  });
  if (other) throw new ConflictException('この請求書にはすでに修正版があります。');
}

export function correctionGuard(companyId: string, data: Record<string, unknown>, selfId?: string) {
  return data.correctsInvoiceId
    ? (tx: Tx) => assertJpCorrectionAllowed(companyId, data, selfId, tx)
    : undefined;
}

export async function assertInvoiceNotSuperseded(
  companyId: string,
  id: string,
  countryCode: string,
  tx?: Tx,
) {
  if (countryCode !== 'JP') return;
  if (tx) await lockOriginal(tx, companyId, id);
  // Close the interval between enqueue and delivery as well. A failed
  // transmission does not replace the original and is rechecked on retry.
  const replacement = await (tx ?? prisma).documentInstance.findFirst({
    where: {
      companyId,
      typeId: 'invoice',
      status: { in: [...EFFECTIVE, 'sending'] },
      data: { path: ['correctsInvoiceId'], equals: id },
    },
    select: { status: true },
  });
  if (replacement?.status === 'sending')
    throw new ConflictException('修正版の送付中です。送付結果を確認してください。');
  if (replacement) throw new ConflictException('修正済みの請求書です。修正版を選択してください。');
}

export function invoiceReplacementGuard(companyId: string, id: string) {
  return (tx: Tx) => assertInvoiceNotSuperseded(companyId, id, 'JP', tx);
}
