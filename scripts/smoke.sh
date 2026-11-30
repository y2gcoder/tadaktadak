#!/usr/bin/env bash
# 로컬 Worker·D1 연결 점검: mise run smoke [dev|preview]
#   dev     vite dev 서버(로컬 workerd)를 띄워 확인한다.
#   preview 빌드 결과(dist)를 vite preview(로컬 workerd)로 띄워 확인한다. 먼저 pnpm build가 필요하다. 기본값.
# 판정: / 와 SPA 경로(/rooms/smoke)가 index.html을 200으로 주고, /api/health가 ok=true(D1에서 select 1 성공)를,
#       /api/없는-경로가 404를 돌려주면 통과(종료 코드 0). 하나라도 어긋나면 서버 로그를 보여 주고 1.
set -euo pipefail
cd "$(dirname "$0")/.."

mode=${1:-preview}
port=${SMOKE_PORT:-5199}
base="http://127.0.0.1:$port"
log=$(mktemp)

case $mode in
  dev) pnpm exec vite dev --host 127.0.0.1 --port "$port" --strictPort >"$log" 2>&1 & ;;
  preview) pnpm exec vite preview --host 127.0.0.1 --port "$port" --strictPort >"$log" 2>&1 & ;;
  *) echo "사용법: $0 [dev|preview]" >&2; exit 2 ;;
esac
server=$!

fail() {
  echo "FAIL  $*" >&2
  echo "--- 서버 로그 ---" >&2
  cat "$log" >&2
  exit 1
}
cleanup() {
  kill "$server" 2>/dev/null || true
  wait "$server" 2>/dev/null || true
  rm -f "$log"
}
trap cleanup EXIT

for _ in $(seq 1 60); do
  curl -s -o /dev/null "$base/api/health" && break
  kill -0 "$server" 2>/dev/null || fail "서버가 시작하지 못했습니다"
  sleep 1
done

for path in / /rooms/smoke; do
  body=$(curl -sf "$base$path") || fail "$path 요청 실패"
  [[ $body == *'<div id="root"></div>'* ]] || fail "$path 가 앱 셸(index.html)이 아닙니다"
  echo "ok    $path → 앱 셸"
done

health=$(curl -s "$base/api/health") || fail "/api/health 요청 실패"
printf '%s' "$health" | node -e '
  const h = JSON.parse(require("fs").readFileSync(0, "utf8"));
  if (h.ok !== true || h.worker !== "ok" || h.d1?.ok !== true) process.exit(1);
' || fail "/api/health 응답이 기대와 다릅니다: $health"
echo "ok    /api/health → Worker 응답, D1 쿼리 실행"

code=$(curl -s -o /dev/null -w '%{http_code}' "$base/api/does-not-exist")
[[ $code == 404 ]] || fail "/api/does-not-exist 가 404가 아니라 $code 입니다"
echo "ok    /api/does-not-exist → 404"

echo "모두 통과했습니다 ($mode)."
