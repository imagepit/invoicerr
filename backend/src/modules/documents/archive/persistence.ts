/**
 * Prisma persistence for the legal archive — same discipline as `documents/persistence.ts`: plain
 * functions, scoped by `companyId`, never a class.
 *
 * NO update or delete function exists here, and that is deliberate: once written, a `DocumentArchive`
 * row is never rewritten again by this code — see the model's own comment in `schema.prisma`.
 * `verifyDocumentArchive` (below) RE-HASHES the stored bytes on every call but never writes its
 * verdict back to the database: even a run that discovers corruption mutates nothing here.
 */
import { NotFoundException } from '@nestjs/common';

import prisma from '@/prisma/prisma.service';
import { DocumentArchiveKind, Prisma } from '../../../../prisma/generated/prisma/client';

import { resolveCompanyCountryCode } from '../country-policy/country-policy';
import { ArchivedArtifactInput, computeArtifactHash, computeContentHash } from './hashing';
import { captureIndex } from './search-index';
import { persistArtifacts, readArchivedArtifact } from './storage';
import { CURRENT_RETENTION_CALC_VERSION } from './retention/calc-version';
import { ServerMessage } from '../messages/server-message';
import { computeRetention } from './retention/compute-retention';
import { defaultRetentionCatalog, RetentionCatalog } from './retention/registry';
import { AttestedDeposit, buildVerdictArtifact, TerminalAuthorityVerdict } from './verdict-artifact';

/** What `artifacts` (the Json column) actually holds — the PLAIN per-artifact hash (never the bytes
 *  themselves, which live under `uri` — see storage.ts) is used to name WHICH artifact was tampered
 *  with when `verify` reports CORRUPTED. */
export interface StoredArtifactMeta {
  role: string;
  mime: string;
  byteLength: number;
  sha256: string;
}

export interface DocumentArchiveResult {
  id: string;
  companyId: string;
  documentId: string | null;
  sourceDocumentId: string | null;
  sourceTypeId: string | null;
  indexSnapshot: ArchiveIndexSnapshot | null;
  /** See `DocumentArchive`'s own schema comment — `'DELIVERY'` for every archive written before this
   *  field existed, and for every ordinary "artifact actually sent" archive since; `'VERDICT'` only
   *  for the authority's own later verdict on one of those. */
  kind: DocumentArchiveKind;
  /** Set only for `kind: 'VERDICT'` — the DELIVERY archive this verdict attests to. */
  parentArchiveId: string | null;
  contentHash: string;
  uri: string;
  artifacts: StoredArtifactMeta[];
  archivedAt: Date;
  retentionUntil: Date | null;
  retentionBasis: string | null;
  /** The same citation as a translatable message, written alongside `retentionBasis`; NULL on every
   *  row written before this column existed, which the UI falls back to `retentionBasis` for. */
  retentionBasisMessage: ServerMessage | null;
  /** See `retention/calc-version.ts` and `schema.prisma`'s own comment on this column. NULL for any
   *  row written before this column existed — the UI (`document-archive-section.tsx`) shows a
   *  "may be stale" notice for those rather than trusting `retentionUntil` at face value. */
  retentionCalcVersion: number | null;
}

export interface ArchiveIndexSnapshot {
  transactionDate?: string | null;
  amount?: number | null;
  currency?: string | null;
  counterparty?: string | null;
  fileName?: string | null;
}

function toArtifactMetas(artifacts: ArchivedArtifactInput[]): StoredArtifactMeta[] {
  return artifacts.map((a) => ({
    role: a.role,
    mime: a.mime,
    byteLength: a.bytes.length,
    sha256: computeArtifactHash(a.bytes),
  }));
}

/** The source type and issue date for this company's document. */
async function resolveArchiveSource(companyId: string, documentId: string) {
  const document = await prisma.documentInstance.findFirst({
    where: { id: documentId, companyId },
    select: { data: true, typeId: true, displayNumber: true },
  });
  if (!document) throw new NotFoundException(`Document "${documentId}" not found.`);
  return {
    ...document,
    issueDate: parseArchiveDate((document.data as Record<string, unknown> | null)?.issueDate),
  };
}

export function parseArchiveDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function storeArchiveArtifacts(documentId: string, artifacts: ArchivedArtifactInput[]) {
  return {
    ...(await persistArtifacts(documentId, artifacts)),
    artifacts: toArtifactMetas(artifacts) as unknown as Prisma.InputJsonValue,
  };
}

export async function archiveRetentionFields(
  companyId: string,
  archivedAt: Date,
  issueDate: Date | undefined,
  catalog: RetentionCatalog = defaultRetentionCatalog,
) {
  const countryCode = await resolveCompanyCountryCode(companyId);
  const retention = computeRetention(catalog.fileFor(countryCode), archivedAt, issueDate);
  return {
    ...retention,
    retentionBasisMessage: retention.retentionBasisMessage as unknown as Prisma.InputJsonValue,
    retentionCalcVersion: CURRENT_RETENTION_CALC_VERSION,
  };
}

/** The artifact metadata a `DocumentArchive` row stores as JSON. */
function artifactsOf(row: { artifacts: Prisma.JsonValue | null }): StoredArtifactMeta[] {
  return (row.artifacts ?? []) as unknown as StoredArtifactMeta[];
}

const archiveDocumentType = { document: { select: { typeId: true } } } as const;

export function toArchiveResult(row: {
  id: string;
  companyId: string;
  documentId: string | null;
  sourceDocumentId: string | null;
  sourceTypeId: string | null;
  document?: { typeId: string } | null;
  indexSnapshot?: Prisma.JsonValue;
  kind?: DocumentArchiveKind;
  parentArchiveId?: string | null;
  contentHash: string;
  uri: string;
  artifacts: Prisma.JsonValue;
  archivedAt: Date;
  retentionUntil: Date | null;
  retentionBasis: string | null;
  retentionBasisMessage?: Prisma.JsonValue;
  // Optional for the same reason `kind`/`parentArchiveId` above are: offline test mocks constructing
  // a row by hand without this column (real Prisma rows always carry it once `prisma generate` has
  // run against the migrated schema).
  retentionCalcVersion?: number | null;
}): DocumentArchiveResult {
  return {
    id: row.id,
    companyId: row.companyId,
    documentId: row.documentId,
    sourceDocumentId: row.sourceDocumentId ?? row.documentId,
    sourceTypeId: row.sourceTypeId ?? row.document?.typeId ?? null,
    indexSnapshot: (row.indexSnapshot ?? null) as unknown as ArchiveIndexSnapshot | null,
    // `?? 'DELIVERY'` covers only offline test mocks that construct a row by hand without the
    // column (real Prisma rows always carry it, `@default(DELIVERY)` — see the schema comment).
    kind: row.kind ?? DocumentArchiveKind.DELIVERY,
    parentArchiveId: row.parentArchiveId ?? null,
    contentHash: row.contentHash,
    uri: row.uri,
    artifacts: artifactsOf(row),
    archivedAt: row.archivedAt,
    retentionUntil: row.retentionUntil,
    retentionBasis: row.retentionBasis,
    retentionBasisMessage: (row.retentionBasisMessage ?? null) as ServerMessage | null,
    retentionCalcVersion: row.retentionCalcVersion ?? null,
  };
}

/**
 * Writes ONE archive for the artifacts actually delivered — called only by `archive-on-send.ts`,
 * and the delivery archive retry sweep.
 *
 * Retention (⚖) is resolved HERE, at write time, for the ISSUING company's own country — never
 * recomputed later: an archive keeps the rule that applied at the moment it was made, the same
 * discipline `mentions/invoice-notes.ts` applies to mentions frozen at issue time. The duration
 * itself is counted from the document's own ISSUE date (`data.issueDate`, see
 * `resolveArchiveSource` above) along the axis each rule declares
 * (`retention/schema.ts#RetentionOrigin`) — never from `archivedAt`, which is only the instant THIS
 * code happened to run and carries no legal weight of its own (see `retention/compute-retention.ts`).
 */
export async function createDocumentArchive(
  input: {
    companyId: string;
    documentId: string;
    artifacts: ArchivedArtifactInput[];
    /** Issue #490 - hash of the `data` these artifacts were rendered from (`document-data-hash.ts`),
     *  see `DocumentArchive.documentDataHash`'s own schema comment. Omitted/null when unknown. */
    documentDataHash?: string | null;
  },
  retentionCatalog: RetentionCatalog = defaultRetentionCatalog,
): Promise<DocumentArchiveResult> {
  const { companyId, documentId, artifacts } = input;
  if (artifacts.length === 0) {
    // Defensive — see archive-on-send.ts's own header: the caller should never call this with an
    // empty array (it short-circuits before reaching here), but an archive with no artifact at all
    // would be a dishonest record ("something was delivered and preserved") for nothing real.
    throw new Error(`Cannot archive document "${documentId}": no artifacts were actually delivered.`);
  }

  const source = await resolveArchiveSource(companyId, documentId);
  const { typeId, issueDate } = source;
  const stored = await storeArchiveArtifacts(documentId, artifacts);
  const archivedAt = new Date();
  const retention = await archiveRetentionFields(companyId, archivedAt, issueDate, retentionCatalog);

  const created = await prisma.documentArchive.create({
    data: {
      companyId,
      documentId,
      sourceDocumentId: documentId,
      sourceTypeId: typeId,
      ...(typeId === 'invoice' ? await captureIndex(companyId, typeId, source) : {}),
      ...stored,
      ...retention,
      documentDataHash: input.documentDataHash ?? null,
      archivedAt,
    },
  });

  return toArchiveResult(created);
}

/** What archiving a terminal authority verdict actually did — read by `archiveTerminalAuthorityVerdict`
 *  (the "never throws" wrapper, see that file's header) to decide whether the "no deposit
 *  archive" case deserves a loud log. `'duplicate'` is the EXPECTED steady state for every poll after
 *  the first that observes the same terminal status (see `verdictKey`'s own schema comment) — never
 *  logged as an error by the caller. */
export type VerdictArchiveOutcome =
  | { archived: true }
  | { archived: false; reason: 'duplicate' | 'no-deposit-archive' };

export interface TerminalVerdictInput extends TerminalAuthorityVerdict {
  companyId: string;
  documentId: string;
}

/**
 * Archives ONE terminal authority verdict (see `DocumentArchive`'s
 * own schema comment and `verdict-artifact.ts`'s header for the full reasoning) under the exact same
 * discipline `createDocumentArchive` above already holds for a deposit: content-hashed
 * (`hashing.ts`), persisted WORM-style (`storage.ts`), and — unlike a deposit — linked to, and given
 * the SAME retention as, the DELIVERY archive it attests to, rather than a freshly resolved one.
 *
 * Idempotent by construction: `verdictKey` (`${documentId}|${providerId}|${statusCode}`) is written
 * via `createMany`+`skipDuplicates`, the identical dedup idiom `authority-events.persistence.ts#
 * createAuthorityEvents` already uses for the very same event — a re-poll rediscovering an
 * already-archived terminal status (or a redelivered queue job) archives nothing a second time and
 * reports `{ archived: false, reason: 'duplicate' }`, never a second row nor an error.
 *
 * Never called for a document with no DELIVERY archive at all (a prior archiving failure —
 * `archive-on-send.ts`'s own `lastArchiveError`): there would be nothing honest to link this verdict
 * to, and no retention to copy — see this function's own "no-deposit-archive" branch. This is a REAL,
 * if rare, failure mode, surfaced to the caller rather than silently inventing a parent.
 */
export async function createAuthorityVerdictArchive(
  input: TerminalVerdictInput,
): Promise<VerdictArchiveOutcome> {
  const { companyId, documentId, providerId, statusCode } = input;

  // The most recent DELIVERY archive for this document — see this function's own header on why a
  // verdict is never archived without one. `kind` is filtered explicitly rather than relying on
  // "the first row" ordering alone: a document could, in principle, already carry an earlier VERDICT
  // row (from a previous terminal status this same provider reported first, e.g. a rejection
  // followed by a corrected re-submission under the same transportRef) that must never be mistaken
  // for the deposit itself.
  const parent = await prisma.documentArchive.findFirst({
    where: { companyId, documentId, kind: DocumentArchiveKind.DELIVERY },
    orderBy: { archivedAt: 'desc' },
  });
  if (!parent) {
    return { archived: false, reason: 'no-deposit-archive' };
  }
  const sourceTypeId = parent.sourceTypeId ?? (await resolveArchiveSource(companyId, documentId)).typeId;

  const receivedAt = new Date();
  const deposit: AttestedDeposit = { documentId, archiveId: parent.id, contentHash: parent.contentHash };
  const artifact = buildVerdictArtifact(
    {
      providerId,
      statusCode,
      statusText: input.statusText,
      reason: input.reason,
      observedAt: input.observedAt,
      rawPayload: input.rawPayload,
    },
    deposit,
    receivedAt,
  );

  // Writing the bytes BEFORE the database row — same order `createDocumentArchive` above already
  // uses, and the same reason: `persistArtifacts` is idempotent (content-hash-addressed), so a
  // `createMany` that turns out to be a duplicate below has already, harmlessly, re-written the exact
  // same bytes to the exact same path rather than left a DB row pointing at nothing.
  const { uri, contentHash } = await persistArtifacts(documentId, [artifact]);
  const verdictKey = `${documentId}|${providerId}|${statusCode}`;

  const { count } = await prisma.documentArchive.createMany({
    data: [
      {
        companyId,
        documentId,
        sourceDocumentId: documentId,
        sourceTypeId,
        kind: DocumentArchiveKind.VERDICT,
        parentArchiveId: parent.id,
        verdictKey,
        contentHash,
        uri,
        artifacts: toArtifactMetas([artifact]) as unknown as Prisma.InputJsonValue,
        archivedAt: receivedAt,
        // Copied VERBATIM from the parent DELIVERY archive — never recomputed. See this model's own
        // schema comment: a verdict proves the fate of its deposit, it has no retention life of its
        // own. `retentionCalcVersion` travels with them for the same reason: the UI's "possibly
        // stale" notice must track the DEPOSIT's own calculation, not silently read as "current"
        // just because the verdict itself was archived today.
        retentionUntil: parent.retentionUntil,
        retentionBasis: parent.retentionBasis,
        retentionBasisMessage: parent.retentionBasisMessage ?? undefined,
        retentionCalcVersion: parent.retentionCalcVersion,
      },
    ],
    skipDuplicates: true,
  });

  return count > 0 ? { archived: true } : { archived: false, reason: 'duplicate' };
}

/**
 * The manual-acceptance manifest's own shape - written by `actions/quote-manual-acceptance.ts`, read
 * back by `findManualAcceptanceArchive` below. Declared HERE, not in the `actions/` module that
 * writes it, so this file's own read side never needs to import back into `actions/` (which itself
 * imports this file to write one) - the same "define the shared shape on the lower-level side"
 * discipline `ArchivedArtifactInput` (hashing.ts) already holds for every archive writer.
 */
export interface ManualAcceptanceManifest {
  kind: 'manual-acceptance';
  documentId: string;
  actorId: string;
  actorName: string;
  actorEmail: string;
  note: string;
  /** ISO 8601 - when the issuer recorded the acceptance (server time), never the client's own claimed
   *  date, which lives inside `note` if they mentioned one at all. */
  acceptedAt: string;
  /**
   * Issue #373 ("quotes with options") - the option name that was accepted, PLUS a frozen snapshot of
   * that option's own lines and total at the moment of acceptance, so the legal record never depends
   * on the document's own `data` (or its VAT-rate catalog, whose ids can change meaning over time -
   * see `vat-rates/registry.ts`'s own header) still agreeing with what was true the day this was
   * archived. Undefined for a quote with fewer than two options - `resolveChosenOption`
   * (`options/quote-options.ts`) never asks for a choice on those, so there is nothing to snapshot.
   */
  option?: AcceptedOptionSnapshot;
  /**
   * Issue #477 - the delivered version this acceptance refers to: the most recent DELIVERY archive
   * of the quote when the issuer recorded the acceptance, named by id AND content hash in the
   * manifest's own bytes, so the record still says which PDF was accepted with no database at all.
   * `null` when the quote has no DELIVERY archive written for its latest send (archiving failed and
   * is being retried, or it was sent before archiving existed): the acceptance still stands, and the
   * manifest says plainly that no archived version could be named.
   */
  deliveredVersion: AcceptedDeliveredVersion | null;
  /**
   * Issue #364 - the file the issuer attached as proof (a scan of the signed paper, say), stored as a
   * second artifact of the SAME archive row under `MANUAL_ACCEPTANCE_ATTACHMENT_ROLE`, so one
   * `contentHash` covers both. Absent when no file was attached.
   */
  attachment?: ManualAcceptanceAttachmentMeta;
}

/** Issue #364 - the attached file, named in the manifest's own bytes. */
export interface ManualAcceptanceAttachmentMeta {
  fileName: string;
  mime: string;
  byteLength: number;
  /** SHA-256 (hex) of the attached bytes, the same value the uploaded file was addressed by. */
  sha256: string;
}

/** Issue #373 - the accepted option, frozen with its own lines and totals. */
export interface AcceptedOptionSnapshot {
  name: string;
  lines: Record<string, unknown>[];
  netMinor: number;
  vatMinor: number;
  grossMinor: number;
  currency: string | null;
}

/** Issue #477 - a DELIVERY archive, named in an acceptance manifest's own bytes. */
export interface AcceptedDeliveredVersion {
  archiveId: string;
  contentHash: string;
}

/**
 * Issue #477 - the e-signature twin of `ManualAcceptanceManifest`, written by
 * `signatures/signatures.service.ts#markSigned` once a client's OTP-verified signature has taken.
 * `deliveredVersion` is never null here: a request that is not bound to a delivered version is never
 * signable in the first place (`signatures/signed-version.ts`).
 */
export interface ESignatureAcceptanceManifest {
  kind: 'e-signature';
  documentId: string;
  signatureId: string;
  /** ISO 8601, the `Signature.signedAt` the same signature row carries. */
  signedAt: string;
  deliveredVersion: AcceptedDeliveredVersion;
  /** SHA-256 over the canonical `data` the request was bound to (`Signature.documentDataHash`). */
  documentDataHash: string;
  option?: AcceptedOptionSnapshot;
}

/** The artifact role a manual-acceptance manifest is stored under - see `DocumentArchiveKind`'s own
 *  schema comment on the `ACCEPTANCE` kind. Named once so this file's writer
 *  (`createManualAcceptanceArchive`) and its read side below agree on the exact same string without
 *  either one hand-typing it twice. */
const MANUAL_ACCEPTANCE_ROLE = 'manual-acceptance';

/** Issue #364 - the artifact role of the file attached to a manual acceptance, stored in the same
 *  ACCEPTANCE row as the manifest. */
const MANUAL_ACCEPTANCE_ATTACHMENT_ROLE = 'manual-acceptance-attachment';

/** The artifact role an e-signature acceptance manifest is stored under (issue #477). Distinct from
 *  `MANUAL_ACCEPTANCE_ROLE` so `findManualAcceptanceArchive` never reads one as the other. */
const ESIGNATURE_ACCEPTANCE_ROLE = 'e-signature';

/**
 * The most recent DELIVERY archive of a document, as an acceptance manifest names it - see
 * `ManualAcceptanceManifest.deliveredVersion`. Only an archive written for the CURRENT delivery
 * counts (`archivedAt >= deliveryConfirmedAt`, the same rule `signatures/signed-version.ts` applies
 * when binding a signature request); an older one belongs to an earlier send and is not named.
 */
export async function findCurrentDeliveredVersion(
  companyId: string,
  documentId: string,
  deliveryConfirmedAt: Date | null,
): Promise<AcceptedDeliveredVersion | null> {
  const archive = await prisma.documentArchive.findFirst({
    where: { companyId, documentId, kind: DocumentArchiveKind.DELIVERY },
    orderBy: { archivedAt: 'desc' },
    select: { id: true, contentHash: true, archivedAt: true },
  });
  if (!archive) return null;
  if (deliveryConfirmedAt && archive.archivedAt.getTime() < deliveryConfirmedAt.getTime()) return null;
  return { archiveId: archive.id, contentHash: archive.contentHash };
}

/**
 * Archives ONE manual quote acceptance (issue #421) - the same WORM discipline every archive in this
 * file holds (content-hashed, `storage.ts`), under its own `kind: ACCEPTANCE` (see that enum's own
 * schema comment for why VERDICT/DELIVERY were both wrong fits). Unlike `createAuthorityVerdictArchive`
 * above, this NEVER refuses for lack of a parent: a manual acceptance is itself a genuine event
 * regardless of whether the quote's own DELIVERY archive exists (a prior `lastArchiveError`, say) -
 * blocking it on that would make a PRESERVATION problem about an unrelated, earlier write also swallow
 * a real business action that has nothing to do with it. When a DELIVERY archive DOES exist, its
 * retention is copied verbatim (same reasoning as VERDICT's own: this evidence is about THAT document,
 * it has no retention life independent of it); otherwise retention is resolved fresh, the exact same
 * way `createDocumentArchive` above does for its own first-ever archive of a document.
 */
export async function createManualAcceptanceArchive(input: {
  companyId: string;
  documentId: string;
  /** The manifest bytes - `actions/quote-manual-acceptance.ts`'s own JSON, already serialized (this
   *  file never knows its shape, the same "content is the caller's business" discipline
   *  `createDocumentArchive` already holds for a DELIVERY's own artifacts). */
  manifest: Uint8Array;
  /** Issue #364 - the attached proof file, written into the SAME row (one `persistArtifacts` call,
   *  one `contentHash`), never added to an existing row afterwards. */
  attachment?: { mime: string; bytes: Uint8Array };
}): Promise<DocumentArchiveResult> {
  const { attachment, ...rest } = input;
  return createAcceptanceArchive({
    ...rest,
    role: MANUAL_ACCEPTANCE_ROLE,
    extraArtifacts: attachment
      ? [{ role: MANUAL_ACCEPTANCE_ATTACHMENT_ROLE, mime: attachment.mime, bytes: attachment.bytes }]
      : [],
  });
}

/**
 * Issue #477 - the e-signature's own ACCEPTANCE archive, same discipline as the manual one above.
 * `parentArchiveId` is the DELIVERY archive the signature request was BOUND to, never "the most
 * recent one": the signer signed that exact version, whatever was archived since.
 */
export async function createESignatureAcceptanceArchive(input: {
  companyId: string;
  documentId: string;
  manifest: Uint8Array;
  parentArchiveId: string;
}): Promise<DocumentArchiveResult> {
  return createAcceptanceArchive({ ...input, role: ESIGNATURE_ACCEPTANCE_ROLE });
}

async function createAcceptanceArchive(input: {
  companyId: string;
  documentId: string;
  manifest: Uint8Array;
  role: string;
  parentArchiveId?: string;
  extraArtifacts?: ArchivedArtifactInput[];
}): Promise<DocumentArchiveResult> {
  const { companyId, documentId, manifest, role } = input;
  const artifacts: ArchivedArtifactInput[] = [
    { role, mime: 'application/json', bytes: manifest },
    ...(input.extraArtifacts ?? []),
  ];
  const parent = await prisma.documentArchive.findFirst({
    where: input.parentArchiveId
      ? { id: input.parentArchiveId, companyId, documentId, kind: DocumentArchiveKind.DELIVERY }
      : { companyId, documentId, kind: DocumentArchiveKind.DELIVERY },
    orderBy: { archivedAt: 'desc' },
  });

  const source =
    parent?.sourceTypeId != null
      ? { typeId: parent.sourceTypeId, issueDate: undefined }
      : await resolveArchiveSource(companyId, documentId);
  const { uri, contentHash } = await persistArtifacts(documentId, artifacts);
  const archivedAt = new Date();
  let retentionUntil: Date | null;
  let retentionBasis: string | null;
  let retentionBasisMessage: ServerMessage | null;
  let retentionCalcVersion: number | null;
  if (parent) {
    retentionUntil = parent.retentionUntil;
    retentionBasis = parent.retentionBasis;
    retentionBasisMessage = (parent.retentionBasisMessage ?? null) as ServerMessage | null;
    retentionCalcVersion = parent.retentionCalcVersion;
  } else {
    const countryCode = await resolveCompanyCountryCode(companyId);
    const retentionFile = defaultRetentionCatalog.fileFor(countryCode);
    const issueDate = source.issueDate;
    const resolved = computeRetention(retentionFile, archivedAt, issueDate);
    retentionUntil = resolved.retentionUntil;
    retentionBasis = resolved.retentionBasis;
    retentionBasisMessage = resolved.retentionBasisMessage;
    retentionCalcVersion = CURRENT_RETENTION_CALC_VERSION;
  }

  const created = await prisma.documentArchive.create({
    data: {
      companyId,
      documentId,
      sourceDocumentId: documentId,
      sourceTypeId: source.typeId,
      kind: DocumentArchiveKind.ACCEPTANCE,
      parentArchiveId: parent?.id ?? null,
      contentHash,
      uri,
      artifacts: toArtifactMetas(artifacts) as unknown as Prisma.InputJsonValue,
      archivedAt,
      retentionUntil,
      retentionBasis,
      retentionBasisMessage: retentionBasisMessage
        ? (retentionBasisMessage as unknown as Prisma.InputJsonValue)
        : Prisma.DbNull,
      retentionCalcVersion,
    },
  });

  return toArchiveResult(created);
}

/** The most recent ACCEPTANCE row holding a manual-acceptance manifest (see the #477 note below). */
async function findLatestManualAcceptanceRow(companyId: string, documentId: string) {
  const candidates = await prisma.documentArchive.findMany({
    where: { companyId, documentId, kind: DocumentArchiveKind.ACCEPTANCE },
    orderBy: { archivedAt: 'desc' },
  });
  return candidates.find((row) => artifactsOf(row).some((meta) => meta.role === MANUAL_ACCEPTANCE_ROLE));
}

/**
 * The most recent manual-acceptance manifest actually archived for this document, read back off
 * storage (never off the `artifacts` metadata column alone, which never carries the note/actor text -
 * only role/mime/byteLength/sha256, see `StoredArtifactMeta`) - `null` for a document that was never
 * manually accepted, or whose manifest is no longer readable from storage (the same honest "cannot
 * prove it" answer `findArchivedPdfArtifact` above gives, never a thrown error over a read this cheap).
 * Used both by `documents.service.ts`'s own read endpoint (the detail page's "Acceptance" section -
 * this app has no document history/timeline view; that section is a current-state summary, not a
 * log) and by this feature's own archive-distinction test - the SAME function proves the manifest was
 * actually written AND lets it be displayed, rather than two independent readers of the same fact.
 */
export async function findManualAcceptanceArchive(
  companyId: string,
  documentId: string,
): Promise<ManualAcceptanceManifest | null> {
  // Issue #477: an e-signature now writes an ACCEPTANCE row too (`ESIGNATURE_ACCEPTANCE_ROLE`), so
  // "the most recent ACCEPTANCE row" is no longer necessarily a manual one - picked by its artifact
  // role, never by kind alone.
  const archive = await findLatestManualAcceptanceRow(companyId, documentId);
  if (!archive) return null;

  return readManualAcceptanceManifest(archive.uri);
}

/**
 * The manual-acceptance manifest stored under this archive row's `uri`, or `null` when it is missing
 * or its bytes are corrupted/truncated - the same "cannot prove it, never throw" posture for both.
 */
async function readManualAcceptanceManifest(uri: string): Promise<ManualAcceptanceManifest | null> {
  const bytes = await readArchivedArtifact(uri, MANUAL_ACCEPTANCE_ROLE, 'application/json');
  if (!bytes) return null;
  try {
    return JSON.parse(bytes.toString('utf8')) as ManualAcceptanceManifest;
  } catch {
    return null;
  }
}

/**
 * Issue #364 - the file attached to the most recent manual acceptance, read back from the ARCHIVE row
 * itself (never from the upload store), so what is downloaded is exactly what was hashed. `null` when
 * the quote was never manually accepted, no file was attached, or the bytes are no longer readable.
 */
export async function findManualAcceptanceAttachment(
  companyId: string,
  documentId: string,
): Promise<{ bytes: Buffer; mime: string; fileName: string } | null> {
  const archive = await findLatestManualAcceptanceRow(companyId, documentId);
  if (!archive) return null;
  const meta = artifactsOf(archive).find((entry) => entry.role === MANUAL_ACCEPTANCE_ATTACHMENT_ROLE);
  if (!meta) return null;

  const [bytes, manifest] = await Promise.all([
    readArchivedArtifact(archive.uri, MANUAL_ACCEPTANCE_ATTACHMENT_ROLE, meta.mime),
    readManualAcceptanceManifest(archive.uri),
  ]);
  if (!bytes) return null;

  // An unreadable manifest only loses the original file name, never the archived bytes.
  return { bytes, mime: meta.mime, fileName: manifest?.attachment?.fileName || 'attachment' };
}

/** Every archive for a document, most recent first — a re-send produces several of them (see the
 *  `DocumentArchive` model's own schema comment), never a single "current" one to replace. */
export async function listDocumentArchives(
  companyId: string,
  documentId: string,
): Promise<DocumentArchiveResult[]> {
  const rows = await prisma.documentArchive.findMany({
    where: { companyId, documentId },
    include: archiveDocumentType,
    orderBy: { archivedAt: 'desc' },
  });
  return rows.map(toArchiveResult);
}

export interface CompanyArchiveFilters {
  typeId?: string;
  allowedTypeIds?: string[];
  from?: Date;
  to?: Date;
  includeDeleted?: boolean;
  limit?: number;
  offset?: number;
}

export async function listCompanyArchives(companyId: string, filters: CompanyArchiveFilters = {}) {
  const { typeId, allowedTypeIds, from, to, includeDeleted = true, limit = 100, offset = 0 } = filters;
  const sourceTypeId = typeId ?? (allowedTypeIds ? { in: allowedTypeIds } : undefined);
  const rows = await prisma.documentArchive.findMany({
    where: {
      companyId,
      OR:
        sourceTypeId === undefined
          ? undefined
          : [{ sourceTypeId }, { sourceTypeId: null, document: { is: { typeId: sourceTypeId } } }],
      archivedAt: { gte: from, lte: to },
      documentId: includeDeleted ? undefined : { not: null },
    },
    include: archiveDocumentType,
    orderBy: [{ archivedAt: 'desc' }, { id: 'desc' }],
    take: Math.min(limit, 500),
    skip: offset,
  });
  return rows.map((row) => {
    const { uri: _uri, ...archive } = toArchiveResult(row);
    return { ...archive, documentExists: row.documentId !== null };
  });
}

/**
 * Reads the plain PDF from the latest delivery archive, or the latest issued snapshot if there
 * is no delivery archive. A delivery containing only a structured artifact such as Factur-X
 * leaves the PDF endpoint to render a human-readable copy with the configured signing policy.
 * The caller's data check runs before reading the stored bytes.
 */
export async function findArchivedPdfArtifact(
  companyId: string,
  documentId: string,
  isServable?: (archivedDataHash: string | null) => boolean,
): Promise<Buffer | null> {
  const delivery = await prisma.documentArchive.findFirst({
    where: { companyId, documentId, kind: DocumentArchiveKind.DELIVERY },
    orderBy: { archivedAt: 'desc' },
  });
  const archive =
    delivery ??
    (await prisma.documentArchive.findFirst({
      where: { companyId, documentId, kind: DocumentArchiveKind.ISSUED_SNAPSHOT },
      orderBy: { archivedAt: 'desc' },
    }));
  if (!archive) return null;
  if (isServable && !isServable(archive.documentDataHash ?? null)) return null;

  const metas = artifactsOf(archive);
  const pdfMeta = metas.find((meta) => meta.role === 'pdf' && meta.mime === 'application/pdf');
  if (!pdfMeta) return null;

  return readArchivedArtifact(archive.uri, pdfMeta.role, pdfMeta.mime);
}

/** The verbatim original file an "imported" document's IMPORT_ORIGINAL archive holds (issue #340) -
 *  used by `documents.service.ts#renderInstancePdf` INSTEAD of the DELIVERY-archive lookup above for a
 *  document at that status, which never has a DELIVERY archive at all (import never sends). `null`
 *  when the document has no IMPORT_ORIGINAL archive (every "imported" document gets exactly one, at
 *  the same write that creates it - `archive/import-original.ts` - so this is a storage-read failure,
 *  never an expected state) or the archive read fails - the same "cannot prove it, answer null" honesty
 *  `findArchivedPdfArtifact` above holds, left for the caller to turn into a refusal rather than a
 *  silently invented substitute.
 *
 *  Role `'import-original'` matches `archive/import-original.ts#IMPORT_ORIGINAL_ROLE` exactly (that
 *  file cannot be imported here without a cycle: it already imports `DocumentArchiveResult` from this
 *  one) - the same hardcoded-string precedent `findArchivedPdfArtifact` sets for role `'pdf'` above. */
export async function findImportOriginalArtifact(
  companyId: string,
  documentId: string,
): Promise<{ bytes: Buffer; mime: string } | null> {
  const archive = await prisma.documentArchive.findFirst({
    where: { companyId, documentId, kind: DocumentArchiveKind.IMPORT_ORIGINAL },
    orderBy: { archivedAt: 'desc' },
  });
  if (!archive) return null;

  const metas = artifactsOf(archive);
  const originalMeta = metas.find((meta) => meta.role === 'import-original');
  if (!originalMeta) return null;

  const bytes = await readArchivedArtifact(archive.uri, originalMeta.role, originalMeta.mime);
  if (!bytes) return null;
  return { bytes, mime: originalMeta.mime };
}

/** 404 (never null) for an id that does not exist or belongs to another company/document — the same
 *  discipline as `documents/persistence.ts#findOwnedDocument`. */
export async function findOwnedArchive(
  companyId: string,
  documentId: string,
  archiveId: string,
): Promise<DocumentArchiveResult> {
  const row = await prisma.documentArchive.findFirst({
    where: { id: archiveId, companyId, documentId },
    include: archiveDocumentType,
  });
  if (!row) {
    throw new NotFoundException(`Archive "${archiveId}" not found for document "${documentId}".`);
  }
  return toArchiveResult(row);
}

export async function findCompanyArchive(
  companyId: string,
  archiveId: string,
): Promise<DocumentArchiveResult> {
  const row = await prisma.documentArchive.findFirst({
    where: { id: archiveId, companyId },
    include: archiveDocumentType,
  });
  if (!row) throw new NotFoundException(`Archive "${archiveId}" not found.`);
  return toArchiveResult(row);
}

export interface ArchiveMismatch {
  role: string;
  /** The PLAIN hash expected for this artifact (`StoredArtifactMeta.sha256`), or the expected
   *  overall framed hash when `role` is `"(overall)"` — see the comment below. */
  expected: string;
  /** The hash actually obtained by re-reading the file, or `null` if the file is missing. */
  actual: string | null;
}

export type ArchiveVerificationResult =
  | { status: 'intact' }
  | { status: 'corrupted'; details: ArchiveMismatch[] };

/**
 * RE-HASHES the bytes actually present on disk and compares them to the RECORDED hash — never a
 * plain re-read of the `contentHash` column (which would prove nothing about the bytes themselves).
 * Two levels of verification:
 *  1. per artifact — the PLAIN hash of each re-read file against its stored `sha256`
 *     (`StoredArtifactMeta`), which lets it NAME which one is at fault;
 *  2. the whole set — the FRAMED hash recomputed over the re-read artifacts (in stored order)
 *     against `contentHash`, which would catch a reordering or substitution that an isolated
 *     artifact-by-artifact comparison would miss if, by an adversarial coincidence, two artifacts
 *     swapped their bytes without any individual `sha256` changing (role `"(overall)"` in the
 *     report).
 * Never modifies the database row — see this file's own header.
 */
export async function verifyDocumentArchive(
  companyId: string,
  documentId: string,
  archiveId: string,
): Promise<ArchiveVerificationResult> {
  const archive = await findOwnedArchive(companyId, documentId, archiveId);
  return verifyArchive(archive);
}

export async function verifyArchive(archive: DocumentArchiveResult): Promise<ArchiveVerificationResult> {
  const mismatches: ArchiveMismatch[] = [];
  const rehashed: ArchivedArtifactInput[] = [];

  for (const meta of archive.artifacts) {
    const bytes = await readArchivedArtifact(archive.uri, meta.role, meta.mime);
    if (bytes === null) {
      mismatches.push({ role: meta.role, expected: meta.sha256, actual: null });
      continue;
    }
    const actual = computeArtifactHash(bytes);
    if (actual !== meta.sha256) {
      mismatches.push({ role: meta.role, expected: meta.sha256, actual });
    }
    rehashed.push({ role: meta.role, mime: meta.mime, bytes });
  }

  if (mismatches.length === 0 && rehashed.length === archive.artifacts.length) {
    const overall = computeContentHash(rehashed);
    if (overall !== archive.contentHash) {
      mismatches.push({ role: '(overall)', expected: archive.contentHash, actual: overall });
    }
  }

  if (mismatches.length === 0) return { status: 'intact' };
  return { status: 'corrupted', details: mismatches };
}
