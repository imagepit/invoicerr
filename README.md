# Issue 49 verification

Compared `8fc452b0b` with `fc3bd2ba2` on 2026-12-16. The application build used `a8c6061b6`. The only subsequent change was the upstream ledger.

## UI and API

[Docker list](docker-list.png) shows Send on the replacement (0002) and no Send on the original (0001). The [original detail](docker-detail.png) links to 0002. A Playwright check also opened both menus. See [browser checks](docker.log) and [health response](health.json). The local build used `imagepit/compose.local.yml` with a separate project, image, fresh credentials and ports 24907 and 24908. All recipients were fictitious and SMTP stayed on Mailpit.

[Cypress list](issue-49-original-list.png) and [Cypress detail](issue-49-original-detail.png) are the original captures from spec 135. Electron clipped the right edge of the detail view, so the separate Docker screenshots above show the full action area. [POST /api/documents/types/invoice/actions/send](issue-49-send.json) contains the HTTP status and JSON response for the original invoice.

## Tests

- Backend Docker runs followed the three shell steps in `.github/workflows/imagepit-harness.yml` on isolated networks. The [base](backend-base.log) and [head](backend-head.log) logs retain each spec result and the Vitest summary. Service output and installation logs are excluded.
- [Regression checks](regression.log) show the four failures before the fix, all 13 tests passing with it and the German control failing when the country condition was removed in a disposable copy.
- Frontend [base](frontend-base.log) and [head](frontend-head.log) have the [same four failures](frontend-failures.log). Both i18n reports are identical ([base](i18n-base.log), [head](i18n-head.log)).
- [Cypress](e2e.log) passed all 14 tests in 43 and all 4 in 135. [Local harness](harness.log) passed. Local paths are abbreviated in logs.

## Commands

Use Node 26.13.1. Run `npm ci --no-audit --no-fund` in each of backend, frontend and e2e. Unit tests and checks ran from the indicated directories.

```sh
(cd frontend && npm run i18n:check)
(cd frontend && npm test -- --maxWorkers=4)
# Inside the Linux test container after Prisma generation, migration and seed
(cd backend && ./node_modules/.bin/vitest run --maxWorkers=2)
imagepit/harness/run.sh
(cd e2e && npm run check:ports && npm run typecheck)
```

The isolated Cypress stack used PostgreSQL 16, Redis 7 and Mailpit on loopback. Use the exports in every shell, with the test environment loaded first for the Cypress command. Backend and frontend used their respective start scripts to load test defaults.

```sh
# Cypress shell only, from the repository root
set -a
. backend/.env.test
set +a

# All three shells
export FRONTEND_URL=http://localhost:24901 VITE_BACKEND_URL=http://localhost:24902
export MAILPIT_URL=http://localhost:24903 MAILPIT_SMTP_PORT=24904 REDIS_URL=redis://localhost:24905
export DATABASE_URL=postgresql://postgres@localhost:24906/invoicerr_test
export CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
export VITE_PORT=24901 PORT=24902 APP_URL=$FRONTEND_URL SMTP_PORT=$MAILPIT_SMTP_PORT

# Backend
(cd backend && export PATH="$PWD/node_modules/.bin:$PATH" && prisma generate && prisma migrate deploy && prisma db seed && npm run build && npm run start:test:built)
# Frontend
(cd frontend && npm run start:test)
# Cypress
(cd e2e && CYPRESS_correctionEvidence=true npx cypress run --spec "cypress/e2e/43-correction-routes.cy.ts,cypress/e2e/135-japan-corrective-invoice.cy.ts")
```
