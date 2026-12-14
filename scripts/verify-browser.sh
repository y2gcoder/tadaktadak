#!/usr/bin/env bash
# 자정 화면 여정 자동 점검: pnpm verify:browser (먼저 mise run build)
# 검증 스킬의 clock.sh로 시각 고정 서버를 띄우고, Chrome만 쓰는 CDP 스크립트 둘을 차례로 실행한 뒤 성공·실패와 관계없이 서버를 끈다.
#   card-browsers.mjs   카드 가상 자정(공개 전 잠김·정각 마감·공개 뒤 열람). 판정: features/cards-midnight.md
#   entry-browsers.mjs  입장 화면 처음 방문·재방문(320×568·390×844). 판정: features/entry-reentry.md
# 환경변수: CHROME_PATH(Chrome·Chromium 실행 파일, 없으면 각 스크립트가 PATH에서 찾는다),
#           VERIFY_BROWSER_PORT(시각 고정 서버 포트, 기본 5299), TADAK_VERIFY_ROOT(실행 디렉터리의 부모, clock.sh 참고).
# 증거: 실행 디렉터리의 evidence/(card-browsers/, entry/ 캡처와 각 스크립트 로그)와 server.log. 마지막에 경로를 출력한다.
# 판정: 두 스크립트가 모두 종료 코드 0이면 0, 하나라도 실패하면 1.
set -euo pipefail
cd "$(dirname "$0")/.."

clock=.agents/skills/verify-tadaktadak/scripts/clock.sh
scripts=.agents/skills/verify-tadaktadak/scripts
port=${VERIFY_BROWSER_PORT:-5299}
base="http://127.0.0.1:$port"

run=$(bash "$clock" start "$port")
trap 'bash "$clock" stop "$run" || true; echo "증거: $run"' EXIT
bash "$clock" doctor "$run"

status=0
echo "== card-browsers.mjs"
node "$scripts/card-browsers.mjs" "$base" "$run/clock" "$run/evidence/card-browsers" 2>&1 | tee "$run/evidence/card-browsers.log" || status=1
echo "== entry-browsers.mjs"
node "$scripts/entry-browsers.mjs" "$base" "$run/evidence/entry" 2>&1 | tee "$run/evidence/entry-browsers.log" || status=1

if (( status == 0 )); then echo "verify:browser 통과"; else echo "FAIL  verify:browser: 위 FAIL 줄과 증거를 보세요" >&2; fi
exit "$status"
