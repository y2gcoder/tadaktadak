#!/usr/bin/env bash
# 운영 합성 확인(읽기 전용): bash scripts/synthetic-health.sh <base-url>
# GET <base-url>/api/health 전송이 끝까지 성공하고(curl 종료 코드 0), HTTP 200이며, 본문이 정확히 JSON 객체 하나이고 그 ok가
# 불리언 true면 정상이다. 본문은 node의 JSON.parse(RFC 8259 JSON만 받음)로 판정한다. 첫 점검이 실패하면 SYNTHETIC_RECHECK_SECONDS(기본 300초) 뒤에 한 번 더 점검한다.
# 종료 코드: 0 정상(첫 점검 또는 재확인), 1 두 번 연속 실패, 2 사용법·준비 오류(curl·node 없음, 임시 파일 생성 실패).
# GitHub ubuntu-latest 러너에 기본 설치된 curl과 node를 그대로 쓴다.
# 요청마다 연결 5초·전체 SYNTHETIC_MAX_TIME_SECONDS(기본 15초) 제한을 두고 리디렉션은 따라가지 않는다.
# 실행 로그가 공개되므로 UTC 시각, HTTP 상태(응답 없음은 000), 판정(전송 실패는 curl 종료 코드)만 출력한다.
# 주소·응답 본문·헤더는 출력하지 않는다. GITHUB_STEP_SUMMARY가 있으면 같은 줄을 실행 요약에도 남기고, 두 번 연속
# 실패하면 GITHUB_OUTPUT에 result=fail을 쓴다. 이 두 기록의 실패는 판정과 종료 코드를 바꾸지 않는다.
set -euo pipefail

base=${1:-}
recheck=${SYNTHETIC_RECHECK_SECONDS:-300}
max_time=${SYNTHETIC_MAX_TIME_SECONDS:-15}
if [[ ! $base =~ ^https?://[^/?#]+$ ]]; then
  echo "사용법: $0 <base-url>  (경로·쿼리 없는 http(s) 주소)" >&2
  exit 2
fi
[[ $recheck =~ ^[0-9]+$ ]] || { echo "SYNTHETIC_RECHECK_SECONDS는 0 이상의 정수여야 합니다" >&2; exit 2; }
[[ $max_time =~ ^[1-9][0-9]*$ ]] || { echo "SYNTHETIC_MAX_TIME_SECONDS는 1 이상의 정수여야 합니다" >&2; exit 2; }

if ! command -v curl >/dev/null || ! command -v node >/dev/null; then
  echo "준비 오류: curl과 node가 필요합니다" >&2
  exit 2
fi
body=$(mktemp 2>/dev/null) || { echo "준비 오류: 임시 파일을 만들지 못했습니다" >&2; exit 2; }
trap 'rm -f "$body"' EXIT

# 실행 기록 파일에 덧붙인다. 쓰지 못해도 무시한다.
record() {
  [[ -n ${!1:-} ]] || return 0
  { printf '%s\n' "$2" >>"${!1}"; } 2>/dev/null || true
}

report() {
  local line
  line="$(date -u +%Y-%m-%dT%H:%M:%SZ) $1"
  echo "$line"
  record GITHUB_STEP_SUMMARY "- $line"
}

# 한 번 점검해 "HTTP 상태와 판정"을 출력하고, 정상이면 0을 돌려준다.
check() {
  local status rc=0 verdict
  : >"$body"
  status=$(curl -s -o "$body" -w '%{http_code}' --connect-timeout 5 --max-time "$max_time" \
    -H 'accept: application/json' -H 'cache-control: no-cache' "$base/api/health" 2>/dev/null) || rc=$?
  [[ $status =~ ^[0-9]{3}$ ]] || status=000
  if ((rc != 0)); then
    verdict="fail(curl=$rc)"
  elif [[ $status != 200 ]]; then
    verdict=fail
  elif ! node -e 'const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit(v !== null && typeof v === "object" && !Array.isArray(v) && v.ok === true ? 0 : 1)' "$body" >/dev/null 2>&1; then
    verdict="fail(ok!=true)"
  else
    verdict=ok
  fi
  report "check=$1 http=$status verdict=$verdict"
  [[ $verdict == ok ]]
}

if check 1; then
  report "result=ok"
  exit 0
fi
report "result=retry-in-${recheck}s"
sleep "$recheck"
if check 2; then
  report "result=recovered"
  exit 0
fi
report "result=fail(2-consecutive)"
record GITHUB_OUTPUT "result=fail"
exit 1
