import { vi } from 'vitest';

import 'dotenv/config';

import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from 'pg';

const migrationFreshTestsEnabled = process.env.MIGRATION_FRESH_TESTS === '1';
const describeGated = migrationFreshTestsEnabled ? describe : describe.skip;

// Two `migrate deploy` runs against a cold database, each ~10-20s - the same generous headroom
// `migration-fresh-schema.spec.ts` gives itself for the identical reason.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const BACKEND_ROOT = join(__dirname, '..', '..');
const MIGRATION_UNDER_TEST = '20261217000000_archive_search_index';

const THROWAWAY_DB_PREFIX = 'invoicerr_migration_archive_search_';

function assertThrowawayName(name: string): asserts name is string {
  if (!name.startsWith(THROWAWAY_DB_PREFIX) || !/^[a-z0-9_]+$/i.test(name)) {
    throw new Error(
      `refusing to operate on database "${name}": it does not carry the required ` +
        `"${THROWAWAY_DB_PREFIX}" throwaway prefix.`,
    );
  }
}

function withDatabase(base: URL, database: string): string {
  const url = new URL(base.toString());
  url.pathname = `/${database}`;
  url.search = '';
  return url.toString();
}

describeGated('archive search migration', () => {
  const dbName = `${THROWAWAY_DB_PREFIX}${process.pid}`;
  assertThrowawayName(dbName);

  let adminClient: Client | undefined;
  let throwawayUrl: string;
  let scratchDir: string | undefined;
  let scratchConfigPath: string | undefined;

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('MIGRATION_FRESH_TESTS=1 requires DATABASE_URL.');
    }
    const baseUrl = new URL(process.env.DATABASE_URL);

    adminClient = new Client({ connectionString: withDatabase(baseUrl, 'postgres') });
    await adminClient.connect();

    assertThrowawayName(dbName);
    await adminClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await adminClient.query(`CREATE DATABASE "${dbName}"`);
    throwawayUrl = withDatabase(baseUrl, dbName);

    // Prisma resolves the migration path from its config, which must itself resolve prisma/config.
    scratchDir = mkdtempSync(join(tmpdir(), 'invoicerr-archive-search-migration-'));
    cpSync(join(BACKEND_ROOT, 'prisma'), scratchDir, { recursive: true });
    rmSync(join(scratchDir, 'migrations', MIGRATION_UNDER_TEST), { recursive: true, force: true });
    scratchConfigPath = join(BACKEND_ROOT, `.migration-archive-search-scratch-config-${process.pid}.ts`);
    writeFileSync(
      scratchConfigPath,
      [
        "import { defineConfig, env } from 'prisma/config';",
        'export default defineConfig({',
        `  schema: '${join(scratchDir, 'schema.prisma')}',`,
        `  migrations: { path: '${join(scratchDir, 'migrations')}' },`,
        "  datasource: { url: env('DATABASE_URL') },",
        '});',
        '',
      ].join('\n'),
    );

    execFileSync('npx', ['prisma', 'migrate', 'deploy', '--config', scratchConfigPath], {
      cwd: BACKEND_ROOT,
      env: { ...process.env, DATABASE_URL: throwawayUrl },
      stdio: 'inherit',
    });
  });

  afterAll(async () => {
    try {
      if (adminClient) {
        assertThrowawayName(dbName);
        await adminClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      }
    } finally {
      await adminClient?.end();
      if (scratchDir) rmSync(scratchDir, { recursive: true, force: true });
      if (scratchConfigPath) rmSync(scratchConfigPath, { force: true });
    }
  });

  it('preserves inbound amounts and dates and copies only known supplier names and numbers', async () => {
    const client = new Client({ connectionString: throwawayUrl });
    await client.connect();
    try {
      await client.query(`
        INSERT INTO "Company" (id,name,"foundedAt",address,"postalCode",city,country,phone,email)
        VALUES ('co','Demo',now(),'','','','Japan','','');
        INSERT INTO "DocumentInstance" (id,"companyId","typeId",data,"updatedAt")
        VALUES ('doc','co','received-invoice','{"supplierNumber":"D-1"}',now());
        INSERT INTO "DocumentArchive" (id,"companyId","documentId","sourceTypeId",kind,"contentHash",uri,artifacts,"indexSnapshot")
        SELECT id, 'co', doc, source, kind::"DocumentArchiveKind",'hash','uri','[]'::jsonb,
          '{"transactionDate":"2026-07-31","amount":1200.123,"currency":"KWD","counterparty":"Demo"}'::jsonb
        FROM (VALUES
          ('a','doc',NULL,'INBOUND_ORIGINAL'),
          ('b',NULL,'expense','INBOUND_ORIGINAL'),
          ('c',NULL,'received-invoice','INBOUND_ORIGINAL'),
          ('d',NULL,NULL,'INBOUND_ORIGINAL'),
          ('e',NULL,'invoice','DELIVERY')
        ) AS rows(id,doc,source,kind);
      `);
      execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
        cwd: BACKEND_ROOT,
        env: { ...process.env, DATABASE_URL: throwawayUrl },
        stdio: 'inherit',
      });
      const { rows } = await client.query(`SELECT "indexTransactionDate"::text AS day,
        "indexAmount"::text AS amount,"indexCurrency" AS currency,"indexCounterparty" AS party,
        "indexCounterpartyAlias" AS alias,"indexDocumentNumber" AS number
        FROM "DocumentArchive" ORDER BY id`);
      const inbound = {
        day: '2026-07-31',
        amount: '1200.1230',
        currency: 'KWD',
        party: null,
        alias: null,
        number: null,
      };
      expect(rows).toEqual([
        { ...inbound, party: 'Demo', number: 'D-1' },
        inbound,
        { ...inbound, party: 'Demo' },
        inbound,
        { day: null, amount: null, currency: null, party: null, alias: null, number: null },
      ]);
    } finally {
      await client.end();
    }
  });
});
