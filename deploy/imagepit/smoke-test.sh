#!/usr/bin/env bash
# Smoke test of Invoicerr on mbp16, through a port-forward to the chart's `api` Service (so it does
# not depend on the tunnel or Cloudflare Access). Checks, in order:
#   1. GET /api/health answers 200.
#   2. The sign-in screen (/auth/sign-in) is served as HTML.
#   3. GET /api/version reports sourceUrl = https://github.com/imagepit/invoicerr (AGPL-3.0 link).
#   4. GET /api/documents/<id>/pdf returns a PDF whose text carries the Japanese document title.
#
# Checks 3 and 4 need a login. They use a company API key, read from the environment and sent to
# curl through a process substitution, so it never appears in argv, in the output, or in a file:
#   INVOICERR_API_KEY          API key of the Japanese company, with `invoices:read` (or
#                              `quotes:read` when INVOICERR_PDF_TYPE_ID=quote). Required.
#   INVOICERR_PDF_DOCUMENT_ID  id of an existing invoice (or quote) of that company. Required.
#   INVOICERR_PDF_TYPE_ID      `invoice` (default) or `quote`.
# Optional:
#   KUBE_CONTEXT (default mbp16), NAMESPACE (default invoicerr), LOCAL_PORT (default 18080).
#
# Usage, without echoing the key (README.md, "Smoke test"):
#   read -rs INVOICERR_API_KEY && export INVOICERR_API_KEY
#   INVOICERR_PDF_DOCUMENT_ID=<id> bash deploy/imagepit/smoke-test.sh
set -euo pipefail

KUBE_CONTEXT="${KUBE_CONTEXT:-mbp16}"
NAMESPACE="${NAMESPACE:-invoicerr}"
LOCAL_PORT="${LOCAL_PORT:-18080}"
SERVICE="svc/invoicerr-api"
EXPECTED_SOURCE_URL="https://github.com/imagepit/invoicerr"
PDF_TYPE_ID="${INVOICERR_PDF_TYPE_ID:-invoice}"

case "$PDF_TYPE_ID" in
  invoice) PDF_TITLE="請求書" ;;
  quote) PDF_TITLE="見積書" ;;
  *)
    echo "INVOICERR_PDF_TYPE_ID must be invoice or quote (got: $PDF_TYPE_ID)" >&2
    exit 2
    ;;
esac

: "${INVOICERR_API_KEY:?set INVOICERR_API_KEY (read -rs INVOICERR_API_KEY && export INVOICERR_API_KEY)}"
: "${INVOICERR_PDF_DOCUMENT_ID:?set INVOICERR_PDF_DOCUMENT_ID to an existing ${PDF_TYPE_ID} id}"

for tool in kubectl curl jq pdftotext; do
  command -v "$tool" >/dev/null || {
    echo "missing tool: $tool" >&2
    exit 2
  }
done

workdir=$(mktemp -d)
pf_pid=""
cleanup() {
  if [ -n "$pf_pid" ]; then
    kill "$pf_pid" 2>/dev/null || true
    wait "$pf_pid" 2>/dev/null || true
  fi
  rm -rf "$workdir"
}
trap cleanup EXIT

base="http://127.0.0.1:${LOCAL_PORT}"
failures=0
pass() { echo "PASS $1"; }
fail() {
  echo "FAIL $1" >&2
  failures=$((failures + 1))
}

# curl with the API key header, given as a curl config on a file descriptor (printf is a shell
# builtin, so the key is never in a process's argv).
curl_auth() {
  curl --config <(printf 'header = "x-api-key: %s"\n' "$INVOICERR_API_KEY") "$@"
}

kubectl --context "$KUBE_CONTEXT" -n "$NAMESPACE" port-forward "$SERVICE" "${LOCAL_PORT}:80" \
  >"$workdir/port-forward.log" 2>&1 &
pf_pid=$!

ready=false
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null "$base/api/health" 2>/dev/null; then
    ready=true
    break
  fi
  if ! kill -0 "$pf_pid" 2>/dev/null; then
    break
  fi
  sleep 1
done
if [ "$ready" != true ]; then
  echo "port-forward to $SERVICE in $NAMESPACE ($KUBE_CONTEXT) did not become ready:" >&2
  cat "$workdir/port-forward.log" >&2
  exit 1
fi

# 1. Health.
code=$(curl -sS -o "$workdir/health" -w '%{http_code}' "$base/api/health")
if [ "$code" = 200 ]; then
  pass "/api/health -> 200 $(head -c 200 "$workdir/health")"
else
  fail "/api/health -> $code"
fi

# 2. Sign-in screen (the SPA's index.html, served by the api pod's nginx).
code=$(curl -sS -o "$workdir/sign-in.html" -w '%{http_code} %{content_type}' "$base/auth/sign-in")
if [[ "$code" == 200\ text/html* ]] && grep -qi '<div id="root"' "$workdir/sign-in.html"; then
  pass "/auth/sign-in -> $code"
else
  fail "/auth/sign-in -> $code"
fi

# 3. Source code link.
code=$(curl_auth -sS -o "$workdir/version.json" -w '%{http_code}' "$base/api/version")
source_url=$(jq -r '.sourceUrl // empty' "$workdir/version.json" 2>/dev/null || true)
if [ "$code" = 200 ] && [ "$source_url" = "$EXPECTED_SOURCE_URL" ]; then
  pass "/api/version sourceUrl -> $source_url (currentVersion $(jq -r '.currentVersion' "$workdir/version.json"))"
else
  fail "/api/version -> $code, sourceUrl '${source_url}' (expected $EXPECTED_SOURCE_URL)"
fi

# 4. Japanese PDF.
pdf_url="$base/api/documents/${INVOICERR_PDF_DOCUMENT_ID}/pdf?typeId=${PDF_TYPE_ID}"
code=$(curl_auth -sS -o "$workdir/document.pdf" -w '%{http_code} %{content_type}' "$pdf_url")
if [[ "$code" == 200\ application/pdf* ]] && [ "$(head -c 5 "$workdir/document.pdf")" = "%PDF-" ]; then
  size=$(wc -c <"$workdir/document.pdf" | tr -d ' ')
  if pdftotext -enc UTF-8 "$workdir/document.pdf" - 2>/dev/null | grep -q "$PDF_TITLE"; then
    pass "${PDF_TYPE_ID} PDF -> $code, ${size} bytes, contains ${PDF_TITLE}"
  else
    fail "${PDF_TYPE_ID} PDF -> $code, ${size} bytes, but its text does not contain ${PDF_TITLE}"
  fi
else
  fail "${PDF_TYPE_ID} PDF -> $code"
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed" >&2
  exit 1
fi
echo "all checks passed"
