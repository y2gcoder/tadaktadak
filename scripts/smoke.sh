#!/usr/bin/env bash
# 로컬 Worker·D1 연결 점검: mise run smoke [dev|preview]
#   dev     vite dev 서버(로컬 workerd)를 띄워 확인한다.
#   preview 빌드 결과(dist)를 vite preview(로컬 workerd)로 띄워 확인한다. 먼저 pnpm build가 필요하다. 기본값.
# 실행마다 임시 상태 디렉터리를 만들어 서버(TADAK_PERSIST_DIR, vite.config.ts)와 마이그레이션(--persist-to)을 같은 임시 D1에
# 붙이고, 끝나면 지운다. 개발 DB(.wrangler/state)는 건드리지 않으며, 실행 전후 내용이 같은지도 확인한다.
# 판정: / 와 SPA 경로(/rooms/smoke)가 index.html을 200으로 주고, /api/health가 ok=true(D1에서 select 1 성공)를,
#       /api/없는-경로가 404를 돌려주고, scripts/room-flow.mjs(방 입장·개인 코드 재입장 여정)와 scripts/card-flow.mjs(카드 전송·열람 권한·마감·공개 경계)와 scripts/gift-flow.mjs(선물 남기기·공개 경계)가 모두 통과하며,
#       Galmuri 폰트·OFL 고지 응답이 공식 패키지 원본과 일치하고, 서버의 Cron 처리기(합성 점검)가 실패 로그 없이 ok이며,
#       테스트 데이터가 임시 D1에만 남았으면 통과.
# 이 스크립트가 직접 띄운 서버만 검사한다. 포트(SMOKE_PORT, 기본 5199)를 이미 누가 쓰고 있으면 검사하지 않고 실패한다.
set -euo pipefail
cd "$(dirname "$0")/.."

mode=${1:-preview}
port=${SMOKE_PORT:-5199}
host=127.0.0.1
base="http://$host:$port"
log=$(mktemp)
state=$(mktemp -d "${TMPDIR:-/tmp}/tadak-smoke.XXXXXX")
server=
dev_state=.wrangler/state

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
stop_server() {
  if [[ -n $server ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
    server=
  fi
}
cleanup() {
  stop_server
  rm -f "$log"
  rm -rf "$state"
}
# 개발 DB의 파일 내용 지문. 없으면 absent.
dev_state_fingerprint() {
  if [[ -d $dev_state ]]; then
    find "$dev_state" -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum | shasum
  else
    echo absent
  fi
}
trap cleanup EXIT

# 무엇이든 이미 이 포트에서 연결을 받으면 다른 서버를 검사하게 되므로 시작하지 않는다.
if (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; then
  fail "$host:$port 를 이미 다른 프로세스가 쓰고 있습니다. 그 서버를 끄거나 SMOKE_PORT로 다른 포트를 고르세요"
fi

dev_before=$(dev_state_fingerprint)
export TADAK_PERSIST_DIR=$state

./node_modules/.bin/wrangler d1 migrations apply DB --local --persist-to "$state" >"$log" 2>&1 \
  || fail "임시 D1 마이그레이션 적용 실패"
echo "ok    임시 D1에 마이그레이션 적용"
node scripts/gift-migration-flow.mjs || fail "기존 선물의 D1 마이그레이션 점검 실패"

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

curl -fsS "$base/fonts/galmuri/Galmuri11.woff2" | cmp -s node_modules/galmuri/dist/Galmuri11.woff2 - \
  || fail "Galmuri11 폰트 응답이 공식 패키지의 원본과 다릅니다"
curl -fsS "$base/fonts/galmuri/ofl.md" | cmp -s node_modules/galmuri/ofl.md - \
  || fail "Galmuri 저작권·OFL 고지 응답이 공식 패키지의 원본과 다릅니다"
echo "ok    Galmuri11 폰트·저작권·OFL 고지 응답이 원본과 일치"

health=$(curl -s "$base/api/health") || fail "/api/health 요청 실패"
printf '%s' "$health" | node -e '
  const h = JSON.parse(require("fs").readFileSync(0, "utf8"));
  if (h.ok !== true || h.worker !== "ok" || h.d1?.ok !== true) process.exit(1);
' || fail "/api/health 응답이 기대와 다릅니다: $health"
echo "ok    /api/health → Worker 응답, D1 쿼리 실행"

code=$(curl -s -o /dev/null -w '%{http_code}' "$base/api/does-not-exist")
[[ $code == 404 ]] || fail "/api/does-not-exist 가 404가 아니라 $code 입니다"
echo "ok    /api/does-not-exist → 404"

node scripts/room-flow.mjs "$base" "$state" || fail "방 여정 점검 실패"
node scripts/card-flow.mjs "$base" "$state" || fail "카드 여정 점검 실패"
# 트리 장식(#8): 달기·옮기기·떼기, 동시 저장, 다른 참여자·다른 방 거절, 재방문. 모두 ok여야 통과.
node scripts/decoration-flow.mjs "$base" || fail "트리 장식 여정 점검 실패"
# 트리 아래 선물(#25): 고정 시각 공개 경계와 실행 시점 Worker·D1의 남기기·목록·권한. 모두 ok여야 통과.
node scripts/gift-flow.mjs "$base" "$mode" || fail "선물 여정 점검 실패"
node scripts/room-management-flow.mjs "$base" "$mode" || fail "방장 관리 여정 점검 실패"
# 옷장 색(#116): 0013 마이그레이션, 내 색만 저장, 권한·출처·24색 밖 거절, 재방문·개인 코드 재입장 유지. 모두 ok여야 통과.
node scripts/participant-color-flow.mjs "$base" || fail "옷장 색 여정 점검 실패"
node scripts/photo-storage-flow.mjs "$base" "$state" || fail "사진 저장소 이전 점검 실패"
if [[ $mode == preview ]]; then
  node scripts/winter-2026-flow.mjs || fail "겨울 시즌 참여 집계 점검 실패"
  node scripts/photo-recovery-flow.mjs || fail "사진 저장소 복구 훈련 실패"
  node scripts/synthetic-check-flow.mjs || fail "Cron 합성 점검 실패"
fi
node scripts/photo-flow.mjs "$base" "$state" || fail "사진 액자 여정 점검 실패"

# 이 서버의 Cron 처리기(합성 점검)를 한 번 실행한다. 여정을 마친 임시 D1·로컬 R2가 정상이면 처리기는 ok이고 실패 로그가 없어야 한다.
scheduled=$(curl -sf --max-time 30 "$base/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*") || fail "Cron 처리기 호출 실패"
[[ $scheduled == ok ]] || fail "Cron 처리기 결과가 ok가 아닙니다: $scheduled"
! grep -qF synthetic_check_failed "$log" || fail "정상 상태에서 합성 점검 실패 로그가 남았습니다"
echo "ok    Cron 처리기(합성 점검) → ok, 실패 로그 없음"

# 검사하는 동안 응답한 것이 끝까지 이 서버였는지 확인한다.
kill -0 "$server" 2>/dev/null || fail "검사 도중 서버가 끝났습니다"
stop_server

# 서버가 만든 방이 임시 D1에 있어야 서버와 마이그레이션이 같은 DB에 붙은 것이다.
rooms=$(./node_modules/.bin/wrangler d1 execute DB --local --persist-to "$state" --json \
  --command "select count(*) as n from rooms" 2>>"$log" | node -e '
    const out = JSON.parse(require("fs").readFileSync(0, "utf8"));
    console.log(out[0]?.results?.[0]?.n ?? 0);
  ') || fail "임시 D1을 읽지 못했습니다"
[[ $rooms -gt 0 ]] || fail "서버가 만든 방이 임시 D1에 없습니다(서버가 다른 DB에 붙었습니다)"
echo "ok    서버와 마이그레이션이 같은 임시 D1을 썼다(방 ${rooms}개)"

[[ $(dev_state_fingerprint) == "$dev_before" ]] || fail "개발 DB(${dev_state})가 바뀌었습니다. 같은 DB를 쓰는 개발 서버가 떠 있었다면 그 서버 때문일 수 있습니다"
echo "ok    개발 DB(${dev_state})는 그대로다"
echo "모두 통과했습니다 ($mode)."
