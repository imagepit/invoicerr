# Invoicerr on mbp16

This directory deploys the IMAGEPIT fork to the `invoicerr` namespace of mbp16 with Argo CD, behind a
Cloudflare Tunnel of its own and Cloudflare Access. It lives only on the `invoicerr-release` branch
(see [`imagepit/README.md`](../../imagepit/README.md) for the branches). Plan:
imagepit/invoicerr#7.

| File | What it is |
| --- | --- |
| `application.yaml` | The Argo CD Application `invoicerr`. Two sources from `invoicerr-release`: the upstream chart `deploy/helm/invoicerr` rendered with `values-mbp16.yaml`, and `k8s/`. **No automated sync.** |
| `values-mbp16.yaml` | Chart values: the image digest, the Secret `invoicerr-env`, archive on the `documents` PVC, no bundled Postgres, no Ingress, `https://invoicerr.image-pit.com`, `DEFAULT_LOCALE=ja`, `SOURCE_CODE_URL`. |
| `k8s/namespace.yaml` | Namespaces `invoicerr` (the app) and `invoicerr-tunnel` (its public entry point, stopped on its own during a restore, imagepit/platform#95). |
| `k8s/postgres.yaml` | PostgreSQL 16 StatefulSet + Service `invoicerr-postgres`, PVC on `standard`. |
| `k8s/tunnel.yaml` | cloudflared for the dedicated tunnel: `invoicerr.image-pit.com` → Service `invoicerr-api`, anything else 404. |
| `smoke-test.sh` | Health, sign-in screen, `sourceUrl`, Japanese PDF, through a port-forward. |

What runs in `invoicerr` once synced:

| Resource | From | Persistent data |
| --- | --- | --- |
| Deployment `invoicerr-api` (nginx + API, runs migrations at boot) | chart | PVC `invoicerr-documents` at `/data` (archived PDFs, uploads), shared with the worker |
| Deployment `invoicerr-worker` (BullMQ) | chart | same PVC |
| Deployment `invoicerr-redis` | chart | PVC `invoicerr-redis` |
| Job `invoicerr-catalogs-release` (Argo CD PreSync hook, every sync) | chart | — |
| StatefulSet `invoicerr-postgres` | `k8s/` | PVC `data-invoicerr-postgres-0` |

All PVCs use `standard` (local-path, `WaitForFirstConsumer`): a volume stays on the node it was first
created on. `invoicerr-documents` is ReadWriteOnce and mounted by both api and worker, so both pods
are scheduled onto that node.

All commands below run from the repository root, on a checkout of `invoicerr-release`
(`git switch invoicerr-release && git pull`), on the Mac that holds the `mbp16` kube context and the
credential-broker.

## First deployment

Run the steps in this order. Steps 1 to 6 are one-time; later releases only need
[Updating](#updating).

### 1. Namespaces

```sh
kubectl --context mbp16 apply -f deploy/imagepit/k8s/namespace.yaml
```

Argo CD adopts them on the first sync (they are also in `k8s/`).

### 2. Secret `invoicerr-env`

One Secret for the chart and for `k8s/postgres.yaml`:

| Key | Read by | Value |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | `invoicerr-postgres` | `openssl rand -hex 24` (hex, so it needs no URL escaping) |
| `DATABASE_URL` | api, worker, `catalogs-release` Job | `postgresql://invoicerr:<POSTGRES_PASSWORD>@invoicerr-postgres:5432/invoicerr_db` |
| `BETTER_AUTH_SECRET` | api, worker, Job | `openssl rand -hex 32` |
| `CREDENTIALS_ENCRYPTION_KEY` | api, worker | `openssl rand -hex 32` (32 bytes in hex, the format `secret-crypto.ts` accepts) |

The values are generated into shell variables and handed to kubectl through a process substitution,
so they never reach the terminal, argv or a file:

```sh
(
  set -euo pipefail
  pg_password=$(openssl rand -hex 24)
  kubectl --context mbp16 -n invoicerr create secret generic invoicerr-env \
    --from-env-file=<(printf '%s=%s\n' \
      POSTGRES_PASSWORD "$pg_password" \
      DATABASE_URL "postgresql://invoicerr:${pg_password}@invoicerr-postgres:5432/invoicerr_db" \
      BETTER_AUTH_SECRET "$(openssl rand -hex 32)" \
      CREDENTIALS_ENCRYPTION_KEY "$(openssl rand -hex 32)")
)
kubectl --context mbp16 -n invoicerr describe secret invoicerr-env   # key names and byte counts only
```

Never recreate this Secret once the database exists: PostgreSQL keeps the password it was initialised
with, a new `BETTER_AUTH_SECRET` signs everyone out, and a new `CREDENTIALS_ENCRYPTION_KEY` makes
every stored channel credential undecryptable. Do not read the Secret back
(`kubectl get secret ... -o yaml/json/jsonpath`).

### 3. Cloudflare Access

Create Access **before** step 4 creates the tunnel, its DNS record and the Secret
`invoicerr-tunnel`, so the hostname is never reachable unprotected. Once the Deployment
`invoicerr-tunnel` exists (applied by an earlier sync or by a restore), cloudflared starts the moment
the Secret appears and the hostname is live: that is what happened in imagepit/invoicerr#7. On a
first deployment the Deployment does not exist yet, and step 5 is what starts cloudflared.

Two self-hosted applications on the same hostname; Cloudflare applies the one with the more specific
path:

| Application | Domain | Policy |
| --- | --- | --- |
| `Invoicerr` | `invoicerr.image-pit.com` | Allow: the owner's Google address only (named in imagepit/invoicerr#7), Google login only (`allowed_idps` = the Google IdP, `auto_redirect_to_identity`) |
| `Invoicerr MCP` | `invoicerr.image-pit.com/api/mcp` | Service Auth (`non_identity`): the service token `invoicerr-mcp` only |

The MCP endpoint is `POST /api/mcp` (the API's global prefix is `/api`). A request there must first
pass Access with the headers `CF-Access-Client-Id` / `CF-Access-Client-Secret`, then Invoicerr
authenticates it with its own API key (`Authorization: Bearer <api-key>`).

Look up the Google identity provider id with `cf-read`
(`GET /accounts/$CLOUDFLARE_ACCOUNT_ID/access/identity_providers`,
`.result[] | select(.type == "google" or .type == "google-apps") | [.id, .name, .type]`), and check
that no `Invoicerr` application exists (`GET .../access/apps`). Then one `cf-access-edit` request,
executed once. Set `OWNER_EMAIL` in the shell first to the address the plan names. The service
token's client secret is returned only at creation: jq writes it straight into
`~/.config/invoicerr/mcp-access.env` (mode 600) and it is never printed.

```sh
export OWNER_EMAIL=<owner's Google address, from imagepit/invoicerr#7>
"$CF_EXEC" cf-access-edit --request-only --reason "invoicerr#7: Access apps Invoicerr + Invoicerr MCP, service token invoicerr-mcp"
"$CF_EXEC" --request-id "<REQUEST_ID>" --wait 30 -- bash -c '
  set -euo pipefail
  : "${OWNER_EMAIL:?export OWNER_EMAIL first}"
  api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/access"
  auth="Authorization: Bearer $CLOUDFLARE_API_TOKEN"
  idp=<GOOGLE_IDP_ID>
  post() { curl -sS -X POST -H "$auth" -H "Content-Type: application/json" "$api/$1" --data "$2"; }

  app=$(post apps "{\"name\":\"Invoicerr\",\"domain\":\"invoicerr.image-pit.com\",\"type\":\"self_hosted\",\"session_duration\":\"24h\",\"allowed_idps\":[\"$idp\"],\"auto_redirect_to_identity\":true}" | jq -er ".result.id")
  post "apps/$app/policies" "$(jq -nc --arg e "$OWNER_EMAIL" --arg idp "$idp" \
    "{name:\"Owner (Google)\",decision:\"allow\",precedence:1,include:[{email:{email:\$e}}],require:[{login_method:{id:\$idp}}]}")" \
    | jq "{success, errors, policy: .result.id}"

  umask 077
  mkdir -p "$HOME/.config/invoicerr"
  token_json=$(post service_tokens "{\"name\":\"invoicerr-mcp\",\"duration\":\"8760h\"}")
  token_id=$(printf "%s" "$token_json" | jq -er ".result.id")
  printf "%s" "$token_json" | jq -er ".result | \"CF_ACCESS_CLIENT_ID=\(.client_id)\nCF_ACCESS_CLIENT_SECRET=\(.client_secret)\"" \
    > "$HOME/.config/invoicerr/mcp-access.env"
  echo "service token $token_id"

  mcp=$(post apps "{\"name\":\"Invoicerr MCP\",\"domain\":\"invoicerr.image-pit.com/api/mcp\",\"type\":\"self_hosted\",\"session_duration\":\"24h\"}" | jq -er ".result.id")
  post "apps/$mcp/policies" "{\"name\":\"MCP service token\",\"decision\":\"non_identity\",\"precedence\":1,\"include\":[{\"service_token\":{\"token_id\":\"$token_id\"}}]}" \
    | jq "{success, errors, policy: .result.id}"
'
ls -l ~/.config/invoicerr/mcp-access.env   # -rw------- ; do not cat it
```

The token is valid for one year (`duration`); renew it before it expires (Zero Trust → Access →
Service Auth). Origin-side verification of the Access JWT (`originRequest.access` in the tunnel
config, as seo-dashboard does) needs the `Invoicerr` application's AUD tag; adding it is a separate
change to `k8s/tunnel.yaml`.

### 4. Tunnel, DNS and Secret `invoicerr-tunnel`

Cloudflare is changed only with the `cloudflare-ops` skill (credential-broker + `cf-exec`), never by
hand in the dashboard. `CF_EXEC="$HOME/Library/Application Support/credential-broker/bin/cf-exec"`.

First, with `cf-read` (auto-approved): the zone id of `image-pit.com`, that neither a DNS record
`invoicerr.image-pit.com` nor a tunnel named `invoicerr` exists yet, and that both Access applications
of step 3 exist with the policies of the table above. It prints each application's policies as
`decision` and the kinds of `include` rule. Expect `allow` with `email` on `Invoicerr` and
`non_identity` with `service_token` on `Invoicerr MCP`. If an application is missing, or a policy is
`bypass` or includes `everyone`, go back to step 3: do not create the tunnel.

```sh
"$CF_EXEC" cf-read --reason "invoicerr#7: zone, DNS, tunnel and Access check" -- sh -c '
  zone=$(curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/zones?name=image-pit.com" | jq -er ".result[0].id")
  echo "zone $zone"
  curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/zones/$zone/dns_records?name=invoicerr.image-pit.com" \
    | jq -r ".result[] | [.type, .name, .content] | @tsv"
  curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel?name=invoicerr&is_deleted=false" \
    | jq -r ".result[] | [.id, .name, .status] | @tsv"
  curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
    "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps" \
    | jq -r ".result[] | select(.domain | startswith(\"invoicerr.image-pit.com\")) | [.id, .name, .domain] | @tsv" \
    | while IFS="$(printf "\t")" read -r id name domain; do
        echo "app $name ($domain)"
        curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
          "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/access/apps/$id/policies" \
          | jq -r ".result[] | \"  policy \(.name): \(.decision), include \([.include[] | keys[0]] | join(\",\"))\""
      done
'
```

Then one `cf-tunnel-edit` request (passkey approval; `--request-only` prints the `approve_url` and the
`id`), executed once. It creates the locally managed tunnel `invoicerr`, stores its run token in the
Secret `invoicerr-tunnel` (key `token`, read by `k8s/tunnel.yaml` as `TUNNEL_TOKEN`) and creates the
proxied CNAME. The tunnel secret and the token go from the API straight into kubectl; only ids are
printed. If the Deployment `invoicerr-tunnel` already exists (an earlier sync), the first command
stops it, so the new Secret cannot start cloudflared; step 5 starts it again.

```sh
kubectl --context mbp16 -n invoicerr-tunnel get deployment invoicerr-tunnel 2>/dev/null \
  && kubectl --context mbp16 -n invoicerr-tunnel scale deployment/invoicerr-tunnel --replicas=0
"$CF_EXEC" cf-tunnel-edit --request-only --reason "invoicerr#7: create tunnel invoicerr + CNAME invoicerr.image-pit.com"
"$CF_EXEC" --request-id "<REQUEST_ID>" --wait 30 -- bash -c '
  set -euo pipefail
  api=https://api.cloudflare.com/client/v4
  auth="Authorization: Bearer $CLOUDFLARE_API_TOKEN"
  zone=<ZONE_ID>
  tunnel_id=$(curl -sS -X POST -H "$auth" -H "Content-Type: application/json" \
    "$api/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel" \
    --data "$(jq -nc --arg s "$(openssl rand -base64 32)" "{name:\"invoicerr\",config_src:\"local\",tunnel_secret:\$s}")" \
    | jq -er ".result.id")
  echo "tunnel $tunnel_id"
  kubectl --context mbp16 -n invoicerr-tunnel create secret generic invoicerr-tunnel \
    --from-env-file=<(printf "token=%s\n" "$(curl -sS -H "$auth" \
      "$api/accounts/$CLOUDFLARE_ACCOUNT_ID/cfd_tunnel/$tunnel_id/token" | jq -er ".result")")
  curl -sS -X POST -H "$auth" -H "Content-Type: application/json" "$api/zones/$zone/dns_records" \
    --data "{\"type\":\"CNAME\",\"name\":\"invoicerr.image-pit.com\",\"content\":\"$tunnel_id.cfargotunnel.com\",\"proxied\":true,\"ttl\":1}" \
    | jq "{success, errors, id: .result.id}"
'
kubectl --context mbp16 -n invoicerr-tunnel describe secret invoicerr-tunnel   # key `token` only
```

Right after the Secret, check without credentials that Access stops every request (no `-L`: the
redirect must not be followed):

```sh
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://invoicerr.image-pit.com/
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://invoicerr.image-pit.com/api/mcp
```

The first must be a 302 to `imagepit.cloudflareaccess.com`, the second a 403. Access answers before
Cloudflare connects to the origin, so this holds whether or not cloudflared runs yet. Anything else
(a 530, a 200, a page of Invoicerr) means Access is not in front of the hostname: keep cloudflared at
0 replicas (`kubectl --context mbp16 -n invoicerr-tunnel scale deployment/invoicerr-tunnel
--replicas=0`, if the Deployment exists) and fix step 3 before going on.

The routing (`invoicerr.image-pit.com` → `invoicerr-api`, else 404) is the ConfigMap in
`k8s/tunnel.yaml`, not a Public Hostname in Cloudflare: the tunnel is locally managed. The shared
tunnel controller is not involved.

### 5. PostgreSQL and cloudflared, before the first sync

The chart's `invoicerr-catalogs-release` Job is a Helm `pre-install,pre-upgrade` hook, which Argo CD
runs as a **PreSync** hook: before any resource of either source is applied. On the very first sync
PostgreSQL (second source) would not exist yet and the Job would fail. So apply `k8s/` once by hand;
Argo CD adopts the same objects afterwards.

```sh
kubectl --context mbp16 apply -k deploy/imagepit/k8s
kubectl --context mbp16 -n invoicerr rollout status statefulset/invoicerr-postgres --timeout=5m
kubectl --context mbp16 -n invoicerr-tunnel rollout status deployment/invoicerr-tunnel --timeout=2m
```

`apply -k` also sets `invoicerr-tunnel` back to 1 replica if step 4 stopped it. Now that cloudflared
runs, repeat the two `curl` checks of step 4: still a 302 and a 403. If not, scale `invoicerr-tunnel`
to 0 at once and fix Access.

Until the first sync, a request that has passed Access gets a 502 (no `invoicerr-api` yet); without
credentials the answers stay the 302 and the 403.

### 6. Application and first sync

```sh
kubectl --context mbp16 apply -f deploy/imagepit/application.yaml
kubectl --context mbp16 -n argocd get application invoicerr   # OutOfSync before the first sync
```

Sync by hand (the Argo CD UI's **Sync**, or the same operation through kubectl):

```sh
kubectl --context mbp16 -n argocd patch application invoicerr --type merge \
  -p '{"operation":{"initiatedBy":{"username":"manual"},"sync":{}}}'
kubectl --context mbp16 -n argocd get application invoicerr -w   # until Synced / Healthy
kubectl --context mbp16 -n invoicerr get pods,pvc
```

The api pod runs the Prisma migrations at boot, so it takes longer to become Ready than the worker.
The PVCs `invoicerr-documents`, `invoicerr-redis` and `data-invoicerr-postgres-0` must be `Bound`.

### 7. After deploy

- **First account.** Open `https://invoicerr.image-pit.com`, pass Access with Google, sign up: the
  first account owns the instance. Create the Japanese company.
- **Smoke test.** Create an invoice for the Japanese company, then an API key for it with
  `invoices:read` (Settings → Integrations → API Keys), and run [the smoke test](#smoke-test).
- **`trustProxyHops`.** The chart default `2` counts cloudflared and the api pod's nginx. After a
  sign-in through the tunnel, the session's recorded IP must be your public IP, not a pod or
  cloudflared address:

  ```sh
  kubectl --context mbp16 -n invoicerr exec invoicerr-postgres-0 -- \
    psql -U invoicerr -d invoicerr_db -Atc 'select "ipAddress" from session order by "createdAt" desc limit 1'
  ```

  If it is a cluster address, change `app.trustProxyHops` in `values-mbp16.yaml` through a PR.
- **Email.** The sender is configured per company in Settings → Email. Until the production SMTP and
  sender address are decided, do not send any document.
- **AGPL-3.0.** The corresponding source is offered by the sidebar's source-code link, which
  `SOURCE_CODE_URL` points at `https://github.com/imagepit/invoicerr` (checked by the smoke test).

## Smoke test

Needs `kubectl`, `curl`, `jq` and `pdftotext` (poppler). It port-forwards to `svc/invoicerr-api`, so
it bypasses the tunnel and Access. The API key is read without echo and passed to curl through a
process substitution; it is never printed.

```sh
read -rs INVOICERR_API_KEY && export INVOICERR_API_KEY     # paste the key, then Enter
INVOICERR_PDF_DOCUMENT_ID=<invoice id> bash deploy/imagepit/smoke-test.sh
unset INVOICERR_API_KEY
```

`INVOICERR_PDF_TYPE_ID=quote` checks a quote (`見積書`, key needs `quotes:read`) instead of an invoice
(`請求書`). It prints one `PASS`/`FAIL` line per check and exits non-zero on any failure.

## MCP client

Create, for the Japanese company, a **draft-only** API key: `quotes:read`, `quotes:write`,
`invoices:read`, `invoices:write`, `clients:read`, `clients:write`, `articles:read`, and **not**
`documents:send`. Without `documents:send` the key can run `save-draft` but `send`, `validate`,
`share-link`, `request-signature` and `cancel` are refused.

The client needs three headers on `https://invoicerr.image-pit.com/api/mcp`: `CF-Access-Client-Id`,
`CF-Access-Client-Secret` (from `~/.config/invoicerr/mcp-access.env`) and
`Authorization: Bearer <api-key>`. Keep the values out of config files and shell history: store the
API key next to the Access token without echoing it, and let the client expand environment variables.

```sh
( umask 077; read -rs key && printf 'INVOICERR_API_KEY=%s\n' "$key" >> ~/.config/invoicerr/mcp-access.env )
```

For Claude Code, for example, an `.mcp.json` entry whose values are `${VAR}` references, started from
a shell that loaded the file (`set -a; . ~/.config/invoicerr/mcp-access.env; set +a; claude`):

```json
{
  "mcpServers": {
    "invoicerr": {
      "type": "http",
      "url": "https://invoicerr.image-pit.com/api/mcp",
      "headers": {
        "CF-Access-Client-Id": "${CF_ACCESS_CLIENT_ID}",
        "CF-Access-Client-Secret": "${CF_ACCESS_CLIENT_SECRET}",
        "Authorization": "Bearer ${INVOICERR_API_KEY}"
      }
    }
  }
}
```

Check: the client can `run_document_action` `save-draft` on a quote and an invoice, and `send` is
refused with a missing-scope error.

## Updating

1. Run the image workflow of imagepit/invoicerr#6 (`.github/workflows/imagepit-image.yml`,
   `workflow_dispatch`) on the current `imagepit-main`. It publishes
   `ghcr.io/imagepit/invoicerr:<sha>` and commits the new `image.digest` to `values-mbp16.yaml` on
   `invoicerr-release` (no commit when the digest is unchanged). Nothing in the cluster changes yet:
   the Application has no automated sync.
2. Review the difference before syncing. Refresh the Application and list what is out of sync, then
   diff the rendered chart against the cluster (the rendered chart contains no Secret):

   ```sh
   git switch invoicerr-release && git pull
   kubectl --context mbp16 -n argocd annotate application invoicerr argocd.argoproj.io/refresh=normal --overwrite
   kubectl --context mbp16 -n argocd get application invoicerr \
     -o jsonpath='{range .status.resources[?(@.status!="Synced")]}{.kind}/{.name}{"\n"}{end}'
   helm template invoicerr deploy/helm/invoicerr -n invoicerr -f deploy/imagepit/values-mbp16.yaml \
     | kubectl --context mbp16 -n invoicerr diff -f -
   kubectl --context mbp16 diff -k deploy/imagepit/k8s
   ```

3. Sync by hand (step 6's `patch`, or the UI), then rerun the smoke test.

Rolling back is the same: revert the digest commit on `invoicerr-release` and sync. A release whose
migration has already run cannot be rolled back by image alone; restore from backup
(imagepit/platform#95).

## Stopping

To take Invoicerr off the internet while keeping the data, stop the tunnel. Set `replicas: 0` in
`k8s/tunnel.yaml` on `invoicerr-release` (PR), then sync. In an emergency, scale first and let Git
catch up; the Application shows OutOfSync until it does:

```sh
kubectl --context mbp16 -n invoicerr-tunnel scale deployment/invoicerr-tunnel --replicas=0
```

To stop the app itself, scale `invoicerr-api` and `invoicerr-worker` to 0 the same way. Deleting the
namespace `invoicerr` (or the Application with cascade, which prunes that namespace) deletes the PVCs
and so the data: back it up first (imagepit/platform#95).
