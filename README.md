# Issue #34 原本検索の検証

基準は `8fc452b0b`。実装を含む `3439ac27a` で backend と frontend を検証し、E2E と台帳を含む `f7880cce8` でローカル harness を実行した。Node は 26.13.1。ログはテスト結果を抜粋し、アプリケーションの個別ログ、個人情報、認証情報、ローカルのユーザーパスを含めていない。

## 検索画面

| 条件 | 期待した取引先 |
|---|---|
| [2026年8月12日から18日まで](screenshots/issue-34-dates.png) | 見本商事、見本印刷 |
| [800円から1,200円まで](screenshots/issue-34-amounts.png) | 見本印刷、架空鉄道（削除済み） |
| [取引先が「鉄道」を含む](screenshots/issue-34-party.png) | 架空鉄道 |
| [8月中、1,000円から2,000円まで、取引先が「見本」を含む](screenshots/issue-34-combined.png) | 見本印刷 |

全件の[ファイル一覧](zip/all-files.txt)と[一覧CSV](zip/all-index.csv)には発行・受領・削除済み経費の3件がある。経費だけを読めるAPIキーでは[ファイル一覧](zip/expenses-files.txt)と[一覧CSV](zip/expenses-index.csv)が経費1件だけになる。ZIPは `unzip -t` で検査し、`unzip -Z1` と `unzip -p <ZIP> index.csv` で取り出した。PDFは添付しない。

## テスト

- backend は [基準](logs/base-backend.log) と [変更後](logs/backend.log) で `.github/workflows/imagepit-harness.yml` の Linux コンテナ手順を使用した。PostgreSQL 16、Chromium、システム日本語フォントなしで実行した。
- [移行検査](logs/migration-linux.log) は同じ Linux イメージで空の PostgreSQL を用意し、5ファイルを別途実行した。新規の索引移行、既存の連絡先、複数会社、列挙型の整合性、旧版の起動時移行を含む。ホストで実行した際に Prisma が旧版スキーマの再現を止めた2件も、この環境では成功した。
- [ローカル harness](logs/harness.log) と [移行安全性](logs/safety.log)、[backend ビルド](logs/nest.log)、[frontend 型検査](logs/build.log)、[E2E 型検査](logs/etsc.log)、[ポート検査](logs/ports.log)を実施した。
- frontend は [基準](logs/base-frontend.log) と [変更後](logs/frontend.log) で下記の同じ4件が失敗した。翻訳の検査は [基準](logs/base-i18n.log) と [変更後](logs/head-i18n.log) の両方で成功した。
- [基準で再現した E2E 34、106 の失敗](logs/base-existing.log) は確定時と送付時の2件が残るため。種類ごとに1件ずつ検証するように直した。[既存 E2E 7本](logs/originals.log) と [新設 E2E 136](logs/136.log) が成功した。
- [Docker Desktop](logs/docker.log) は `imagepit/compose.local.yml` のコピーでプロジェクト名、イメージ名、公開ポートを分離した。アプリは 34808、Mailpit は 34803。ヘルスチェック、画面経路、経費の保存・検索・取得とZIP、受領請求書の仕入先別名、記号の部分一致を確認した。

### frontend の既知の失敗

- `src/components/date-picker.spec.tsx` の `hands back local midnight of today, not the current instant`
- `src/lib/i18n.spec.ts` の `lets a later supported language win over an unsupported one`
- `src/lib/i18n.spec.ts` の `keeps the dates in English for a stub catalog language such as ja`
- `src/lib/i18n.spec.ts` の `falls back to English when every detected language is unsupported`

## 実行コマンド

各 npm プロジェクトで `npm ci` を実行した。backend の全件検査と移行検査では Linux コンテナ内で `npm ci --ignore-scripts` と Prisma の生成・移行・seed を実行した。

```sh
(cd backend && npm run build)
(cd backend && ./node_modules/.bin/vitest run --maxWorkers=2)
(cd backend && MIGRATION_FRESH_TESTS=1 ./node_modules/.bin/vitest run --maxWorkers=2 src/prisma/migration-*.spec.ts src/prisma/sync-schema-real-postgres.spec.ts)
(cd frontend && npm test -- --maxWorkers=4)
(cd frontend && npm run i18n:check && npx tsc -b)
imagepit/harness/run.sh
node --test .github/migration-safety/check.test.mjs
node .github/migration-safety/check.mjs backend/prisma/migrations/20261217000000_archive_search_index/migration.sql
```

E2E では専用の PostgreSQL、Redis、Mailpit を使用した。DATABASE_URL は専用 DB の接続文字列を設定し、認証情報は省略した。Chrome は macOS のローカル版を指定した。

```sh
export FRONTEND_URL=http://localhost:34628 VITE_BACKEND_URL=http://localhost:34400
export APP_URL=http://localhost:34628 VITE_PORT=34628 PORT=34400
export REDIS_URL=redis://localhost:34637 MAILPIT_URL=http://localhost:34802
export MAILPIT_SMTP_PORT=34102 SMTP_PORT=34102
(cd backend && node --env-file=.env.test dist/src/main)
(cd frontend && node --env-file=.env.test node_modules/vite/bin/vite.js --strictPort)
cd e2e
npm run check:ports
npm run typecheck
npx cypress run --config video=false --spec "cypress/e2e/{34-document-archive,106-credit-note-archive-delivery,112-import-historical-documents,114-download-imported-original,133-archive-originals,134-document-history,135-japan-corrective-invoice}.cy.ts"
CYPRESS_archiveEvidence=1 npx cypress run --config video=false --spec cypress/e2e/136-archive-search.cy.ts
```
