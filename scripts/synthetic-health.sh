#!/usr/bin/env bash
# 운영 합성 확인(읽기 전용): bash scripts/synthetic-health.sh <base-url>
# GET <base-url>/api/health가 HTTP 200이고 본문의 ok가 true면 정상이다. 첫 점검이 실패하면 SYNTHETIC_RECHECK_SECONDS(기본 300초)
# 뒤에 한 번 더 점검하고, 둘 다 실패일 때만 1로 끝난다. 요청마다 연결 5초·전체 15초 제한을 두고 리디렉션은 따라가지 않는다.
# 실행 로그가 공개되므로 UTC 시각, HTTP 상태(연결 실패는 000), 판정만 출력한다. 주소·응답 본문·헤더는 출력하지 않는다.
# GITHUB_STEP_SUMMARY가 있으면 같은 줄을 실행 요약에도 남긴다.
set -euo pipefail

base=${1:-}
recheck=${SYNTHETIC_RECHECK_SECONDS:-300}
if [[ ! $base =~ ^https?://[^/?#]+$ ]]; then
  echo "사용법: $0 <base-url>  (경로·쿼리 없는 http(s) 주소)" >&2
  exit 2
fi
[[ $recheck =~ ^[0-9]+$ ]] || { echo "SYNTHETIC_RECHECK_SECONDS는 0 이상의 정수여야 합니다" >&2; exit 2; }

body=$(mktemp)
trap 'rm -f "$body"' EXIT

report() {
  local line
  line="$(date -u +%Y-%m-%dT%H:%M:%SZ) $1"
  echo "$line"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then echo "- $line" >>"$GITHUB_STEP_SUMMARY"; fi
}

# 한 번 점검해 "HTTP 상태 판정"을 출력하고, 정상이면 0을 돌려준다.
check() {
  local status
  : >"$body"
  status=$(curl -s -o "$body" -w '%{http_code}' --connect-timeout 5 --max-time 15 \
    -H 'accept: application/json' -H 'cache-control: no-cache' "$base/api/health" 2>/dev/null) || true
  [[ $status =~ ^[0-9]{3}$ ]] || status=000
  if [[ $status != 200 ]]; then
    report "check=$1 http=$status verdict=fail"
    return 1
  fi
  if ! jq -e '.ok == true' "$body" >/dev/null 2>&1; then
    report "check=$1 http=$status verdict=fail(ok!=true)"
    return 1
  fi
  report "check=$1 http=$status verdict=ok"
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
exit 1
