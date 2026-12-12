# IMAGEPIT fork of Invoicerr

This directory holds everything specific to the IMAGEPIT fork (`imagepit/invoicerr`) of
[invoicerr-app/invoicerr](https://github.com/invoicerr-app/invoicerr): how the branches are used, how
upstream is pulled in, and how to run the fork's own source on Docker Desktop before deploying it to
Kubernetes. Fork tooling lives here, with CI entry points under `.github/workflows/` and the Claude
Code Stop configuration under `.claude/`. Deployment files live on the release branch in
`deploy/imagepit/`.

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

**Land an upstream merge with a merge commit, never squash or rebase.** Pushing the merge that
`sync-upstream.sh` made keeps it as is. When the merge goes through a pull request from a work branch,
choose "Create a merge commit" on GitHub. Squash and rebase drop the second parent, so `upstream/dev` stops being an ancestor of
`imagepit-main` even though its content is there. Two things then break: the touchpoint check fails on
every branch with `base.commit (...) is not an ancestor of HEAD`, and the next `sync-upstream.sh` merges
from the old common ancestor again and repeats every conflict already resolved. This happened with
#42 and was repaired by #44.

If it happens anyway, record the ancestry again without changing any file, and land that with a merge
commit too:

```bash
git switch -c imagepit/record-upstream-<short-sha> origin/imagepit-main
git merge -s ours --no-ff upstream/dev   # tree unchanged; adds upstream/dev as the second parent
git diff origin/imagepit-main HEAD       # must print nothing
git merge-base HEAD upstream/dev         # must equal base.commit in the ledger
```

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

As of 2026-12-12, the inherited workflows, including the test workflows, are manually disabled.
Keep them disabled. `imagepit-harness.yml` is the fork's own checks and backend-test workflow;
`imagepit-image.yml` handles the fork's image build separately.

Historical state on 2026-12-04: Actions was enabled on the fork (`actions/permissions` → `enabled: true`) but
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

## Upstream touchpoints and Japanese rules

`upstream-touchpoints.json` records every change relative to its `base.commit`, a full 40-character
SHA obtained with `git merge-base HEAD upstream/dev`. `base.repo` is `invoicerr-app/invoicerr` and
`base.branch` is `dev`. For each upstream file changed, add one `modified` row with `path`, `feature`,
`category` and `reason`; cite the PR that introduced the change and explain why this file needs it.
Categories are `差し込み口`, `本家の不具合修正`, `挙動の変更`, or `移設予定`. Only use `差し込み口`
when the source already contains an `IMAGEPIT:` marker (not in JSON or binary files).

Each added file needs an `added` row with `path` and `feature`. A trailing `/` covers added files
under that directory, not upstream modifications. `imagepit/` has one directory row; the Stop
settings and harness workflow each have their own row. Delete obsolete rows when their diff
disappears. File deletion cannot be allowed by a ledger row. After changing the ledger, commit it
with the corresponding source changes: the default check compares the baseline to HEAD.

`rules/japan.md` uses the columns `ID`, `ルール`, `根拠`, `テスト`. Keep IDs stable, cite a section of
`documentation/docs/developer-guide/countries/japan.md` or an implementation PR, and specify tests
as `path::test name` (separate multiple references with `<br>`). Names must be literal declaration
names, not a concatenation of `describe` and `it`; parameterized tests use the unexpanded name.
Expense rules cite parent issue #9 as well as implementation PRs #30, #31 or #33. Optional values
and unimplemented mechanisms must not become mandatory rules.

If no test is found, leave the test cell empty and put one ID per line in `rules/allow-untested.txt`,
followed by `# YYYY-MM-DD reason`. Remove that entry when adding a test. This only excludes missing
test assignments, never misspelled test names or duplicate IDs. The initial list has 40 rules,
39 matched and 1 acknowledged untested rule. This check proves that declarations exist, not that
tests passed or that they fully enforce the rule.

```bash
imagepit/harness/run.sh                 # committed HEAD, CI-equivalent checks
imagepit/harness/run.sh --hook          # staged, unstaged and untracked changes too

TOOL=/Users/imagepit/github-runners/_tools/spec-harness/v0.3.0/bin/spec-harness
"$TOOL" eval fork-touchpoints report --ledger imagepit/upstream-touchpoints.json
"$TOOL" eval rule-trace --rules imagepit/rules/japan.md \
  --allow-untested-file imagepit/rules/allow-untested.txt
```

The wrapper requires Git and Python 3 and uses only the installed v0.3.0 CLI; it never installs or
updates shared tools. Success is silent with exit 0. Violations print both checks' reasons to
stderr and exit 2. Missing tools, invalid inputs or execution errors fail CI with exit 1; a Stop
hook reports `未実施` and exits 0 for those errors. `CI` being present always selects strict handling.

The Claude Code Stop hook runs the executable only when it exists in `CLAUDE_PROJECT_DIR` (so `dev`
is unaffected), with a 120-second timeout. It reads `session_id` from the Stop JSON, or
`CLAUDE_SESSION_ID` as a fallback, and records timestamp, branch, check and paths/rule IDs in
`$(git rev-parse --git-common-dir)/imagepit-harness/rejections.log` as JSONL. The session identifier
is hashed. Three consecutive rejections are enforced; the fourth is logged as `released` and exits
0, then the counter resets. A successful or unavailable check also resets it. Without a session ID
there is no bypass. This counter never bypasses CI. State and logs live outside the tracked tree.

After a successful upstream merge, `sync-upstream.sh` prints the new common ancestor and the ledger
update steps; it neither rewrites the ledger nor pushes. Update `base.commit`, run the check, remove
stale rows and add new changes, then run it again and commit. After updating `base.commit`, merge
`imagepit-main` into every open work branch: a branch without that baseline as an ancestor fails the
check. Do not copy the new SHA alone onto an older branch.

### Runner and backend tests

`imagepit-harness.yml` runs two jobs on pushes to `imagepit-main` and same-repository PRs into it.
Fork PRs are excluded at job level. Both jobs use `[self-hosted, macOS, ARM64, mac-studio, invoicerr]`,
read-only contents permission, full history and checkout without persisted credentials. The runner
is installed at `/Users/imagepit/github-runners/invoicerr`; the CLI is under the separate versioned
`/Users/imagepit/github-runners/_tools/spec-harness/` directory. Do not modify that shared installation
from this repository. Docker Desktop must be running. Inspect status without reading credentials:

```bash
gh api repos/imagepit/invoicerr/actions/runners \
  --jq '.runners[] | {name, status, busy, labels: [.labels[].name]}'
gh run list -R imagepit/invoicerr --workflow imagepit-harness.yml
gh run view -R imagepit/invoicerr <run-id>
(cd /Users/imagepit/github-runners/invoicerr && ./svc.sh status)
docker info --format '{{.ServerVersion}}'
```

The backend job runs in Linux on Docker Desktop: `node:26.13.1-bookworm`, matching the Dockerfile's
builder, with Debian `chromium` and `CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`. It checks the Node
version against `.nvmrc`. No system Japanese font package is installed; `fc-list :lang=ja` must be
empty so the PDF test verifies the bundled Noto Sans JP. On macOS, Hiragino can take precedence and
make that test fail even when the same Linux rendering path works.

Postgres 16 and the test container share a network named for the run ID and attempt, with no host
ports. `git archive HEAD` streams only committed source into the container; there is no bind mount
of the runner's checkout. Dependencies, generated Prisma clients and test files stay in the
container's writable layer. A container-local Git index lets repository guard tests use `git ls-files`
on the exported source. Untracked `.env` files never enter the container. The final `always()`
step removes both containers, Postgres's anonymous volume and the network, including after failure.
Only OS package installation runs as root; dependency installation, Prisma and tests run as the
unprivileged `node` user so permission-denial tests exercise actual filesystem restrictions.
The database is disposable and needs no production secrets. Redis and external integrations are
not provisioned by this lane; their tests retain the existing gates.

To reproduce, commit the source being tested first. A local Node installation is not needed.
Export unique names, then execute the three shell blocks from
[imagepit-harness.yml](../.github/workflows/imagepit-harness.yml) in order:

```bash
export DOCKER_NETWORK="invoicerr-harness-local-$(date +%s)-$$"
export POSTGRES_CONTAINER="$DOCKER_NETWORK-db"
export TEST_CONTAINER="$DOCKER_NETWORK-tests"
# 1. Start Postgres 16
# 2. Run backend tests in Linux
# 3. Remove test containers and network (also when step 1 or 2 fails)
```

The second block installs Chromium without recommended packages, then runs `npm ci --ignore-scripts`,
`prisma generate`, `prisma migrate deploy`, `prisma db seed`, and `vitest run --maxWorkers=2`, all
inside `backend/` in the container. Keep the cleanup block in a `finally`/EXIT handler when scripting
these steps locally. Check that `docker container inspect "$TEST_CONTAINER" "$POSTGRES_CONTAINER"`
and `docker network inspect "$DOCKER_NETWORK"` find no remaining resources afterwards.

Do not rewrite upstream tests to hide platform failures; report failing names and reasons in the
PR. Frontend and E2E execution is outside this workflow. Before merging, run `actionlint`; pass a
temporary config with `self-hosted-runner.labels: [mac-studio, invoicerr]` so it recognizes the custom
runner labels. No repository-wide actionlint configuration is required.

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
