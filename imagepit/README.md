# IMAGEPIT fork of Invoicerr

This directory holds everything specific to the IMAGEPIT fork (`imagepit/invoicerr`) of
[invoicerr-app/invoicerr](https://github.com/invoicerr-app/invoicerr): how the branches are used, how
upstream is pulled in, and how to run the fork's own source on Docker Desktop before deploying it to
Kubernetes. Nothing outside `imagepit/` (and, on the release branch, `deploy/imagepit/`) is
IMAGEPIT-specific.

## Branches

| Branch | Role | Who writes to it |
| --- | --- | --- |
| `dev` | A pure copy of upstream `invoicerr-app/invoicerr` `dev`. Only ever fast-forwarded. | `imagepit/sync-upstream.sh` |
| `imagepit-main` | Integration branch for the Japan work. **The fork's default branch**: pull requests target it. | Reviewed PRs, and the upstream merge from `dev` |
| `invoicerr-release` | Cut from `imagepit-main`, plus the deployment files in `deploy/imagepit/`. | Release work |

Argo CD reads only the Helm chart and `deploy/imagepit/` from `invoicerr-release`.

**Why `imagepit-main` and not `imagepit`.** Orca names every worktree branch in this repository
`imagepit/<task>` (the Git user name as prefix). Git stores branches as paths, so a branch called
`imagepit` and a branch called `imagepit/issue-1-local-docker` cannot exist side by side, locally or
on GitHub: creating one fails with `cannot lock ref 'refs/heads/imagepit'`. This was hit on
2026-12-04 by the first run of the sync script, and the integration branch was renamed to
`imagepit-main`. Never create a branch named exactly `imagepit` here.

Never commit to `dev`: the sync script refuses to fast-forward a `dev` that has commits upstream does
not, and stops there.

### What goes upstream, what stays here

- **Upstream-able** (country data such as a `data/jp.json` catalog, generic features, bug fixes):
  write it as a self-contained commit that does not touch `imagepit/` or `deploy/imagepit/`, so it can
  be cherry-picked onto upstream `dev` and proposed there as its own PR.
- **IMAGEPIT-only** (this directory, `deploy/imagepit/`, local tooling): keep it inside those two
  directories, so merges from upstream never conflict with it.

A PR that mixes the two is split before review.

## Syncing with upstream

```bash
bash imagepit/sync-upstream.sh
```

It adds the `upstream` remote if missing, fast-forwards `dev` to `upstream/dev` (stopping if it cannot),
merges `dev` into `imagepit-main` (stopping on a conflict and leaving the merge for you to resolve), and
prints the `git push` commands. It never pushes. Run it from a clean working tree; it also works from
a linked worktree.

## GitHub Actions on the fork

The workflows under `.github/workflows/` are upstream's. The ones that publish images, deploy the
docs, cut releases, call Claude, or hit real third-party APIs need upstream's secrets and must not run
here. These are to be disabled with `gh workflow disable -R imagepit/invoicerr <file>`:

| Workflow | Why it is disabled |
| --- | --- |
| `compliance-live.yml` | Real tax-authority API round-trips, needs upstream's credentials |
| `company-lookup-live.yml` | Real company registers, nightly, needs upstream's credentials |
| `docker-dev.yml` | Publishes upstream's dev image |
| `docker-pr.yml` | Publishes per-PR images to upstream's registry |
| `docker-publish.yml` | Publishes upstream's release image |
| `docs-deploy.yml` | Deploys upstream's documentation site |
| `release.yml` | Cuts upstream releases |
| `claude.yml` | Upstream's Claude bot, needs its secrets |
| `claude-code-review.yml` | Upstream's Claude PR review, needs its secrets |

The test workflows (`cypress.yml`, `scenarios.yml`, `dco.yml`, `codeql.yml`) stay enabled.

State on 2026-12-04: Actions is enabled on the fork (`actions/permissions` → `enabled: true`) but
GitHub has registered **no** workflow yet (`gh api repos/imagepit/invoicerr/actions/workflows` →
`total_count: 0`), as is usual for a fork until someone confirms the workflows in the repository's
Actions tab. `gh workflow disable` therefore answers `HTTP 404 ... not found on the default branch`
and nothing could be disabled. Until the workflows are registered nothing runs. Once they are
(Actions tab → "I understand my workflows, go ahead and enable them"), run immediately:

```bash
for wf in compliance-live.yml company-lookup-live.yml docker-dev.yml docker-pr.yml \
  docker-publish.yml docs-deploy.yml release.yml claude.yml claude-code-review.yml; do
  gh workflow disable -R imagepit/invoicerr "$wf"
done
gh workflow list -R imagepit/invoicerr --all
```

## Checking a change on screen (Docker Desktop)

`imagepit/compose.local.yml` builds the image from this checkout and runs it with Postgres, Redis and
Mailpit. App on <http://localhost:8088>, Mailpit on <http://localhost:8025>, both bound to 127.0.0.1.
Every email goes to Mailpit and nothing is sent outside.

```bash
cp imagepit/.env.example imagepit/.env
# fill POSTGRES_PASSWORD, BETTER_AUTH_SECRET and CREDENTIALS_ENCRYPTION_KEY with fresh values:
#   openssl rand -hex 24   (Postgres)    openssl rand -hex 32   (the two others)
docker compose -f imagepit/compose.local.yml --env-file imagepit/.env up --build -d
docker compose -f imagepit/compose.local.yml --env-file imagepit/.env ps
```

`imagepit/.env` is excluded by `imagepit/.gitignore` (the root `.gitignore` only covers the root
`.env`). The first build takes several minutes; `invoicerr` turns `healthy` once `/api/health` answers.
Open <http://localhost:8088>, sign up: the first account is the instance's administrator.

- **Rebuild after a code change**: run the same `up --build -d` again. The database, Redis and the
  `documents_data` volume (issued documents' archive and received invoices, mounted on `/data`) are
  kept.
- **Stop**: `docker compose -f imagepit/compose.local.yml --env-file imagepit/.env down`
- **Reset all data**: `docker compose -f imagepit/compose.local.yml --env-file imagepit/.env down -v`
  (deletes the database, the archive and the mail). `POSTGRES_PASSWORD` is applied only when the
  database volume is created, so changing it also needs `down -v`.

**Ports.** The app defaults to 8088, not 8080, because agentsview listens on 8080 on IMAGEPIT
machines. If 8088 is taken too (`lsof -nP -iTCP:8088 -sTCP:LISTEN` names the owner), set `APP_PORT`
and `APP_URL` in `imagepit/.env` to the same free port, e.g. `APP_PORT=8090` and
`APP_URL=http://localhost:8090`, then run `up -d` again. The two must agree: `APP_URL` is the base URL
of the sign-in cookies and of every link in the emails.

Mailpit's port 8025 is the same as the upstream dev stack's: stop one stack before starting the other.

**Apple Silicon**: no `platform:` override is needed. The base image
`ghcr.io/invoicerr-app/server-image:latest` is published for `linux/arm64` and `linux/amd64`
(`docker manifest inspect`, checked 2026-12-04), and the builder stages use `$BUILDPLATFORM`, so the
image builds and runs natively on arm64.

## E2E tests and hot-reload development

`compose.local.yml` is only for checking on screen; Cypress does not use it. E2E and hot-reload
development run on upstream's dev stack, as described in the root `CLAUDE.md`:

```bash
nvm install && nvm use                              # Node 26, from .nvmrc (all three projects require it)
docker compose -f docker-compose.dev.yml up -d     # Postgres :5433, Redis :6379, Mailpit :1025/:8025

# once per fresh checkout / fresh database
(cd backend && npm ci && set -a && . ./.env.test && set +a \
  && npx prisma generate && npx prisma migrate deploy \
  && PATH="$PWD/node_modules/.bin:$PATH" npx prisma db seed)
(cd frontend && npm ci)
(cd e2e && npm ci)

# two terminals
cd backend && REDIS_URL=redis://localhost:6379 \
  CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  npm run start:test                                # API on :4000
cd frontend && npm run start:test                   # SPA on :6284

cd e2e && set -a && . ../backend/.env.test && set +a && export REDIS_URL=redis://localhost:6379 \
  && npx cypress run --spec "cypress/e2e/21-document-lifecycle.cy.ts"
```

Three things the upstream files do not say, each found on 2026-12-04 on a Mac:

- `backend/.env.test` pins `REDIS_URL=redis://localhost:6399` (an e2e-only Redis upstream runs), while
  `docker-compose.dev.yml` publishes Redis on 6379. Without the `REDIS_URL` override the backend
  refuses to boot ("Redis is required to boot ... unreachable at redis://localhost:6399"), and the
  Cypress tasks that read Redis point at the wrong port too.
- `npm run start:test` does not migrate: a new dev database needs `prisma migrate deploy` and
  `prisma db seed` first (the same two commands upstream CI runs).
- The backend renders PDFs with Chromium and the Mac has none at the Linux paths it looks for. Without
  `CHROMIUM_EXECUTABLE_PATH` every "send" fails ("PDF renderer unavailable: no Chromium executable
  found") and the document ends `send_failed`. Pointing it at the installed Google Chrome is enough.

Stop everything afterwards: Ctrl-C both `start:test` processes, then
`docker compose -f docker-compose.dev.yml down`.

## AGPL-3.0

Invoicerr is licensed under the AGPL-3.0 (`LICENSE`). Offering a modified version to users over a
network obliges us to offer those users the corresponding source of the version they use (AGPL-3.0
section 13). The on-screen link to that source is added by imagepit/invoicerr#4 (Japanese documents,
emails and screens).
