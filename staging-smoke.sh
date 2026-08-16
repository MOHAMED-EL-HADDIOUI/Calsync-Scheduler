#!/usr/bin/env bash
set -euo pipefail

: "${BASE_URL:=http://127.0.0.1:3000}"

check() {
  local path="$1"
  local expected="${2:-200}"
  local status
  status=$(curl -sS -o /tmp/calsync-smoke-body -w '%{http_code}' "$BASE_URL$path")
  if [[ "$status" != "$expected" ]]; then
    echo "FAIL $path: HTTP $status" >&2
    sed -n '1,5p' /tmp/calsync-smoke-body >&2 || true
    exit 1
  fi
  echo "PASS $path: HTTP $status"
}

check /
check /health
check /ready
