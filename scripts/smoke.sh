#!/usr/bin/env bash
# 로컬 Worker·D1 연결 점검: mise run smoke [dev|preview]
#   dev     vite dev 서버(로컬 workerd)를 띄워 확인한다.
#   preview 빌드 결과(dist)를 vite preview(로컬 workerd)로 띄워 확인한다. 먼저 pnpm build가 필요하다. 기본값.
# 시작 전에 로컬 D1(.wrangler/state)에 migrations/를 적용한다.
# 판정: / 와 SPA 경로(/rooms/smoke)가 index.html을 200으로 주고, /api/health가 ok=true(D1에서 select 1 성공)를,
#       /api/없는-경로가 404를 돌려주고, scripts/room-flow.mjs(방 만들기·입장·재방문·잘못된 코드·시도 제한·다른 방 접근)가
#       모두 통과하면 통과(종료 코드 0). 하나라도 어긋나면 서버 로그를 보여 주고 1.
# 이 스크립트가 직접 띄운 서버만 검사한다. 포트(SMOKE_PORT, 기본 5199)를 이미 누가 쓰고 있으면 검사하지 않고 실패한다.
set -euo pipefail
cd "$(dirname "$0")/.."

mode=${1:-preview}
port=${SMOKE_PORT:-5199}
host=127.0.0.1
base="http://$host:$port"
log=$(mktemp)
server=

case $mode in
  dev | preview) ;;
  *) echo "사용법: $0 [dev|preview]" >&2; exit 2 ;;
esac

fail() {
  echo "FAIL  $*" >&2
  echo "--- 서버 로그 ---" >&2
  cat "$log" >&2
  exit 1
}
cleanup() {
  if [[ -n $server ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  rm -f "$log"
}
trap cleanup EXIT

# 무엇이든 이미 이 포트에서 연결을 받으면 다른 서버를 검사하게 되므로 시작하지 않는다.
if (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; then
  fail "$host:$port 를 이미 다른 프로세스가 쓰고 있습니다. 그 서버를 끄거나 SMOKE_PORT로 다른 포트를 고르세요"
fi

./node_modules/.bin/wrangler d1 migrations apply DB --local >"$log" 2>&1 || fail "로컬 D1 마이그레이션 적용 실패"
echo "ok    로컬 D1 마이그레이션 적용"

# .bin/vite는 node를 exec하므로 $!가 서버 프로세스 자신이다(정리할 때 이 PID를 끈다).
# 준비 판정에서 로그의 주소를 찾으므로 색 코드를 끈다(CI는 FORCE_COLOR로 색을 켤 수 있다).
NO_COLOR=1 ./node_modules/.bin/vite "$mode" --host "$host" --port "$port" --strictPort >"$log" 2>&1 &
server=$!

# 준비 판정: 이 서버가 살아 있고, 이 포트로 열었다고 스스로 출력했고, 그 주소가 응답한다.
ready=
for _ in $(seq 1 60); do
  kill -0 "$server" 2>/dev/null || fail "서버가 시작하지 못하고 끝났습니다"
  if perl -pe 's/\e\[[0-9;]*m//g' "$log" | grep -qF "$base/" && curl -s -o /dev/null "$base/api/health"; then
    ready=1
    break
  fi
  sleep 1
done
[[ -n $ready ]] || fail "서버가 60초 안에 준비되지 않았습니다"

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

node scripts/room-flow.mjs "$base" || fail "방 여정 점검 실패"

# 검사하는 동안 응답한 것이 끝까지 이 서버였는지 확인한다.
kill -0 "$server" 2>/dev/null || fail "검사 도중 서버가 끝났습니다"
echo "모두 통과했습니다 ($mode)."
