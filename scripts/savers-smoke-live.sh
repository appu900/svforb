#!/usr/bin/env bash
# Post-deploy smoke check for svforb. Safe against production: GETs without login, plus unsigned webhook POSTs
# that the server must reject before reading them. Nothing is created, changed or charged.
# Usage: scripts/savers-smoke-live.sh [base]   (default https://s4b.saveful.app/api/v1)
#        SAVERS_EXPECT=on scripts/savers-smoke-live.sh https://staging…/api/v1   (staging with SAVERS_ENABLED=true)
set -u
B="${1:-https://s4b.saveful.app/api/v1}"
EXPECT="${SAVERS_EXPECT:-off}"
fail=0
check() { # name method path expected-status [body]
  local name=$1 method=$2 path=$3 want=$4 body=${5:-}
  local got
  if [ "$method" = POST ]; then
    got=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X POST -H 'content-type: application/json' --data "$body" "$B$path")
  else
    got=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$B$path")
  fi
  if [[ " $want " == *" $got "* ]]; then echo "ok   $name ($got)"; else echo "FAIL $name: got $got, want $want"; fail=1; fi
}

check "health"                          GET  /health                          "200"
# Existing features still mounted (need login → 401, never 404/5xx)
check "existing: billing payments"      GET  /billing/payments                "401 403"
# New code is deployed: webhook routes exist and refuse unsigned events (400), never 404/5xx
check "savers webhook (platform)"       POST /payments/webhook/stripe         "400" '{}'
check "savers webhook (connect)"        POST /payments/webhook/stripe-connect "400" '{}'
if [ "$EXPECT" = off ]; then
  # SAVERS_ENABLED=false → every Savers route is hidden
  check "savers hidden: modules"        GET  /savers/modules                  "404"
  check "savers hidden: past-due"       GET  /admin/billing/past-due          "404"
  check "savers hidden: internal API"   GET  /internal/savers/discover        "404"
else
  check "savers on: modules needs login" GET /savers/modules                  "401"
  check "savers on: past-due needs admin" GET /admin/billing/past-due         "401 403"
  check "savers on: internal needs HMAC" GET /internal/savers/discover        "401"
fi
lat=$(curl -s -o /dev/null -w '%{time_total}' --max-time 20 "$B/health")
echo "health latency ${lat}s"
[ $fail = 0 ] && echo "SMOKE PASS" || echo "SMOKE FAIL"
exit $fail
