#!/usr/bin/env bash
# 자정 화면 여정 자동 점검: pnpm verify:browser (먼저 mise run build)
# 검증 스킬의 clock.sh로 시각 고정 서버를 띄우고, Chrome만 쓰는 CDP 스크립트 둘을 차례로 실행한 뒤 성공·실패와 관계없이 서버를 끈다.
#   card-browsers.mjs   카드 가상 자정(공개 전 잠김·정각 마감·공개 뒤 열람). 판정: features/cards-midnight.md
#   entry-browsers.mjs  입장 화면 처음 방문·재방문(320×568·390×844). 판정: features/entry-reentry.md
# 환경변수: CHROME_PATH(Chrome·Chromium 실행 파일, 없으면 각 스크립트가 PATH에서 찾는다),
#           VERIFY_BROWSER_PORT(시각 고정 서버 포트, 기본 5299), TADAK_VERIFY_ROOT(실행 디렉터리의 부모, clock.sh 참고).
# 증거: TADAK_VERIFY_ROOT 아래 verify-browser.*/run-*/(실행 디렉터리)의 evidence/(card-browsers/, entry/ 캡처와 각 스크립트 로그)와 server.log. 마지막에 경로를 출력한다.
# 판정: 두 스크립트가 모두 종료 코드 0이고 서버를 끈 것까지 확인되면 0, 하나라도 실패하면 1(중단 신호는 130·143·129).
# 종료 트랩은 서버를 띄우기 전에 건다. 정상 종료·실패·SIGINT·SIGTERM·SIGHUP에서 모두 clock.sh stop을 부른다.
set -euo pipefail
cd "$(dirname "$0")/.."

clock=.agents/skills/verify-tadaktadak/scripts/clock.sh
scripts=.agents/skills/verify-tadaktadak/scripts
port=${VERIFY_BROWSER_PORT:-5299}
base="http://127.0.0.1:$port"

# 이 실행만의 부모 디렉터리를 먼저 만든다. start가 실행 디렉터리 경로를 돌려주기 전에 중단돼도 트랩이 그 안에서 서버를 찾아 끈다.
tmp=${TMPDIR:-/tmp}
parent=${TADAK_VERIFY_ROOT:-${tmp%/}/tadak-verify}
mkdir -p "$parent"
export TADAK_VERIFY_ROOT
TADAK_VERIFY_ROOT=$(mktemp -d "${parent%/}/verify-browser.XXXXXX")
run=
child=

# 서버를 끄지 못하면(stop 실패) 여정 결과와 관계없이 실패로 끝낸다.
cleanup() {
  local code=$?
  trap - EXIT INT TERM HUP
  # 진행 중인 여정이 있으면 SIGTERM으로 Chrome 그룹을 정리하게 하고 기다린다. 20초 안에 안 끝나면 강제로 끝내고 실패로 친다.
  if [[ -n $child ]] && kill -0 "$child" 2>/dev/null; then
    kill -TERM "$child" 2>/dev/null || true
    for _ in $(seq 1 200); do kill -0 "$child" 2>/dev/null || break; sleep 0.1; done
    if kill -0 "$child" 2>/dev/null; then
      echo "FAIL  여정 프로세스(PID $child)가 SIGTERM 뒤 20초 안에 끝나지 않아 SIGKILL을 보냅니다" >&2
      kill -KILL "$child" 2>/dev/null || true
      code=1
    fi
    wait "$child" 2>/dev/null || true
  fi
  [[ -n $run ]] || run=$(find "$TADAK_VERIFY_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'run-*' | head -1)
  if [[ -n $run && -f $run/port ]]; then
    if ! bash "$clock" stop "$run"; then
      echo "FAIL  시각 고정 서버를 끄지 못했습니다: $run" >&2
      code=1
    fi
  fi
  [[ -z $run ]] || echo "증거: $run"
  if (( code == 0 )); then echo "verify:browser 통과"; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

run=$(bash "$clock" start "$port")
bash "$clock" doctor "$run"

# 여정은 뒤에서 띄우고 wait로 기다린다. 앞에서 띄우면 bash가 신호 트랩을 그 여정이 끝날 때까지 미룬다.
# wait는 신호에 바로 깨어나고, 트랩(cleanup)이 진행 중인 여정에 SIGTERM을 보내 Chrome 그룹을 정리하게 한 뒤 서버를 끈다.
# 출력은 증거 디렉터리의 로그 파일에 바로 쓰고(tee 없음) 끝난 뒤 보여 준다. 로그 파일을 열거나 다시 읽지 못하면 그 여정은 실패다.
# Node의 console.log는 파일 쓰기 오류를 삼킬 수 있어 종료 코드 0만 믿지 않는다. 로그의 마지막 줄이 그 여정의 완료 표식이어야 통과다.
journey() {
  local name=$1 done_line=$2 log="$run/evidence/$1.log" code=0
  shift 2
  echo "== $name.mjs"
  node "$scripts/$name.mjs" "$@" >"$log" 2>&1 &
  child=$!
  wait "$child" || code=$?
  child=
  cat "$log" || { echo "FAIL  $name 로그를 읽지 못했습니다: $log" >&2; code=1; }
  if (( code == 0 )) && [[ $(tail -n 1 "$log" 2>/dev/null) != "$done_line" ]]; then
    echo "FAIL  $name 로그의 마지막 줄이 완료 표식('$done_line')이 아닙니다(로그 쓰기 실패 또는 잘림): $log" >&2
    code=1
  fi
  return "$code"
}
status=0
journey card-browsers "카드 자정 두 브라우저 여정 모두 통과" "$base" "$run/clock" "$run/evidence/card-browsers" || status=1
journey entry-browsers "입장 화면 처음 방문·재방문 여정 모두 통과" "$base" "$run/evidence/entry" || status=1

(( status == 0 )) || echo "FAIL  verify:browser: 위 FAIL 줄과 증거를 보세요" >&2
exit "$status"
