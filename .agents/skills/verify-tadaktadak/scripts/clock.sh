#!/usr/bin/env bash
# 타닥타닥 화면 검증용 시각 고정 서버(scripts/clock-server.mjs)를 띄우고, 점검하고, 시각을 바꾸고, 끈다.
# 저장소 루트에서 실행한다. 먼저 `mise run build`가 필요하다.
#
#   run=$(.agents/skills/verify-tadaktadak/scripts/clock.sh start [port])   # 실행 디렉터리 경로를 출력
#   .agents/skills/verify-tadaktadak/scripts/clock.sh doctor "$run"
#   .agents/skills/verify-tadaktadak/scripts/clock.sh clock  "$run" pre|open|after|real|<ISO>
#   .agents/skills/verify-tadaktadak/scripts/clock.sh db     "$run"          # 표별 행 수(읽기 전용, 내용은 출력하지 않음)
#   .agents/skills/verify-tadaktadak/scripts/clock.sh stop   "$run"
#
# 실행 디렉터리: ${TADAK_VERIFY_ROOT:-${TMPDIR:-/tmp}/tadak-verify}/run-<시각>-<pid>/
#   clock        서버 시각 파일(비어 있으면 실제 시각)      server.pid, port   이 helper가 띄운 서버
#   server.log   요청 줄(메서드·경로·상태)만 남는 서버 로그   evidence/          캡처·스냅샷·판정 기록
# 서버는 새 세션·프로세스 그룹(그룹 번호 = 서버 PID)으로 띄우고, 끌 때는 그 그룹 전체에 신호를 보낸다(workerd 등 하위 프로세스 포함).
# stop은 server.pid가 없어도 명령줄(`<node> scripts/clock-server.mjs <port> <run>/clock`)로 이 실행 디렉터리의 서버를 찾는다.
# SIGTERM 뒤 5초 안에 그룹이 끝나지 않거나(그 뒤 SIGKILL), 임시 SQLite가 남거나, 포트를 듣는 프로세스가 남으면 실패한다.
# 성공하면 clock·server.pid·port만 지운다. server.log와 evidence/는 남긴다.
# 서버의 임시 SQLite(시스템 임시 디렉터리의 tadak-clock.*)는 clock-server.mjs가 종료하면서 지운다.
set -euo pipefail

cmd=${1:-}
root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
cd "$root"

die() { echo "FAIL  $*" >&2; exit 1; }
need_run() {
  run=${1:-}
  [[ -n $run && -d $run && -f $run/port ]] || die "실행 디렉터리를 주세요(start가 출력한 경로)"
  run=$(cd "$run" && pwd)   # 끝의 / 등을 정리해 start가 서버 명령줄에 넘긴 경로와 같은 모양으로 맞춘다
  port=$(cat "$run/port")
  pid=$(cat "$run/server.pid" 2>/dev/null || true)
}
listener() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1; }
# PID가 이 실행 디렉터리의 서버인지: 명령줄이 정확히 `<node> scripts/clock-server.mjs <port> <run>/clock`이어야 한다.
# PID가 재사용됐거나 다른 실행 디렉터리를 넘긴 경우 다른 프로세스를 끄지 않게 한다.
owns() {
  [[ -n ${1:-} ]] && kill -0 "$1" 2>/dev/null || return 1
  local command
  command=$(ps -o command= -p "$1" 2>/dev/null) || return 1
  [[ $command == *" scripts/clock-server.mjs $port $run/clock" ]]
}
# 이 실행 디렉터리의 서버 PID들. pid 파일이 아니라 명령줄로 찾으므로 pid 기록 전에 중단됐어도 찾는다.
server_pids() {
  local p c
  while read -r p c; do
    [[ $c == *" scripts/clock-server.mjs $port $run/clock" ]] && echo "$p"
  done < <(ps -A -o pid= -o command=)
  return 0
}
groups_alive() {
  local g
  for g in "$@"; do kill -0 -- "-$g" 2>/dev/null && return 0; done
  return 1
}
wait_groups_gone() {   # wait_groups_gone <0.1초 단위 횟수> <그룹...>
  local n=$1
  shift
  for _ in $(seq 1 "$n"); do groups_alive "$@" || return 0; sleep 0.1; done
  ! groups_alive "$@"
}
# 서버 그룹을 끄고, 그룹·임시 SQLite·포트 리스너가 모두 사라졌는지 확인한다. 하나라도 남으면 실패(1).
stop_server() {
  local p g failed=0 groups=() files=()
  for p in $(server_pids); do
    g=$(ps -o pgid= -p "$p" 2>/dev/null | tr -d ' ')
    if [[ $g != "$p" ]]; then
      echo "FAIL  서버 PID $p 가 자기 프로세스 그룹의 대표가 아닙니다(그룹 ${g:-?}). 그룹 신호를 보내지 않습니다" >&2
      failed=1
      continue
    fi
    groups+=("$g")
    file=$(db_file "$p")
    [[ -z $file ]] || files+=("$file")
  done
  if (( ${#groups[@]} > 0 )); then
    for g in "${groups[@]}"; do kill -TERM -- "-$g" 2>/dev/null || true; done
    if ! wait_groups_gone 50 "${groups[@]}"; then
      echo "FAIL  서버 그룹(${groups[*]})이 SIGTERM 뒤 5초 안에 끝나지 않아 SIGKILL을 보냅니다" >&2
      failed=1
      for g in "${groups[@]}"; do kill -KILL -- "-$g" 2>/dev/null || true; done
      wait_groups_gone 50 "${groups[@]}" || echo "FAIL  서버 그룹(${groups[*]})이 SIGKILL 뒤에도 남았습니다" >&2
    fi
  fi
  if (( ${#files[@]} > 0 )); then
    for file in "${files[@]}"; do
      [[ -e $file ]] || continue
      echo "FAIL  임시 SQLite가 남았습니다: $file (지웁니다)" >&2
      rm -rf "$(dirname "$file")"
      failed=1
    done
  fi
  if [[ -n $(listener "$port") ]]; then
    echo "FAIL  127.0.0.1:$port 를 듣는 프로세스(PID $(listener "$port"))가 남았습니다" >&2
    failed=1
  fi
  return "$failed"
}
# 시각 파일은 같은 디렉터리의 임시 파일에 쓰고 rename으로 바꾼다. 서버가 쓰는 도중의 빈 파일(=실제 시각)을 읽지 않게 한다.
write_clock() { printf '%s' "$1" >"$run/clock.next" && mv -f "$run/clock.next" "$run/clock"; }
db_file() { lsof -p "$1" -Fn 2>/dev/null | sed -n 's/^n//p' | grep '/tadak-clock\.[^/]*/d1\.sqlite$' | head -1; }

case $cmd in
  start)
    port=${2:-5299}
    [[ -f dist/worker/index.js && -f dist/client/index.html ]] || die "dist가 없습니다. mise run build를 먼저 실행하세요"
    [[ -z $(listener "$port") ]] || die "127.0.0.1:$port 를 이미 다른 프로세스가 씁니다. 그 서버는 건드리지 말고 다른 포트를 고르세요"
    node=$(mise which node) || die "mise의 node를 찾지 못했습니다(mise run setup)"
    tmp=${TMPDIR:-/tmp}
    base=${TADAK_VERIFY_ROOT:-${tmp%/}/tadak-verify}
    run="${base%/}/run-$(date +%Y%m%dT%H%M%S)-$$"
    mkdir -p "$run/evidence"
    # 서버 명령줄에 넘기는 경로를 절대 경로로 맞춘다. TADAK_VERIFY_ROOT가 상대 경로여도 doctor·stop의 소유권 비교(need_run)와 같은 모양이 된다.
    run=$(cd "$run" && pwd)
    write_clock ""
    echo "$port" >"$run/port"
    # 서버를 새 세션·프로세스 그룹으로 띄운다(detached = setsid). 띄운 직후 PID를 임시 파일에 쓰고 rename으로 바꿔
    # server.pid가 반쯤 쓰인 상태로 보이지 않게 한다. pid 기록 전에 중단돼도 stop은 명령줄로 서버를 찾는다.
    # 띄운 뒤 pid를 기록하지 못하면(쓰기·이름 변경·읽기 실패) 명령줄로 그 서버를 찾아 그룹째 끄고 실패한다.
    if ! "$node" -e '
      const { spawn } = require("node:child_process");
      const { openSync, renameSync, writeFileSync } = require("node:fs");
      const [node, port, run] = process.argv.slice(1);
      const log = openSync(`${run}/server.log`, "w");
      const server = spawn(node, ["scripts/clock-server.mjs", port, `${run}/clock`], { detached: true, stdio: ["ignore", log, log] });
      writeFileSync(`${run}/server.pid.next`, String(server.pid));
      renameSync(`${run}/server.pid.next`, `${run}/server.pid`);
      server.unref();
    ' "$node" "$port" "$run" || ! pid=$(cat "$run/server.pid"); then
      stop_server || true
      rm -rf "$run/server.pid.next"
      rm -f "$run/server.pid" "$run/clock" "$run/port"
      die "서버 PID를 기록하지 못해 띄운 서버를 그룹째 껐습니다. 로그: $run/server.log"
    fi
    # 준비 확인 전체에 15초, 요청마다 2초(--max-time) 제한을 둔다. 연결만 받고 응답하지 않는 서버에서도 아래 정리 경로에 닿는다.
    deadline=$((SECONDS + 15))
    while (( SECONDS < deadline )); do
      kill -0 "$pid" 2>/dev/null || { cat "$run/server.log" >&2; die "서버가 시작하지 못하고 끝났습니다"; }
      if grep -qF "http://127.0.0.1:$port/" "$run/server.log" && curl -fsS --max-time 2 "http://127.0.0.1:$port/api/health" >/dev/null 2>&1; then
        echo "$run"
        exit 0
      fi
      sleep 0.2
    done
    # 준비되지 않은 서버는 이 helper가 띄운 것이므로 그룹째 끄고, 끝난 것을 확인한 뒤 실패한다.
    stop_server || die "준비되지 않은 서버를 끄지 못했습니다. 실행 디렉터리: $run"
    rm -f "$run/server.pid" "$run/clock" "$run/port"
    die "15초 안에 준비되지 않아 띄운 서버(PID $pid)를 껐습니다. 로그: $run/server.log"
    ;;

  doctor)
    need_run "${2:-}"
    fails=0
    check() { if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; fails=$((fails + 1)); fi; }
    node=$(mise which node) || die "mise의 node를 찾지 못했습니다(mise run setup)"
    check "서버 PID $pid 가 살아 있고 이 실행 디렉터리의 clock-server.mjs" 'owns "$pid"'
    check "127.0.0.1:$port 를 듣는 프로세스가 이 helper가 띄운 PID" '[[ $(listener "$port") == "$pid" ]]'
    check "/api/health ok(Worker 응답, 임시 SQLite 쿼리)" \
      'curl -fsS --max-time 2 "http://127.0.0.1:$port/api/health" | "$node" -e "const h=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\")); process.exit(h.ok===true&&h.d1?.ok===true?0:1)"'
    check "제공하는 앱 셸이 현재 dist/client/index.html과 같음(최신 빌드)" \
      'curl -fsS --max-time 2 "http://127.0.0.1:$port/" | cmp -s dist/client/index.html -'
    check "임시 SQLite가 시스템 임시 디렉터리의 tadak-clock.* 안에 있음(.wrangler/state 아님)" '[[ -n $(db_file "$pid") ]]'
    value=$(cat "$run/clock")
    echo "info  서버 시각: ${value:-실제 시각}"
    (( fails == 0 )) || exit 1
    ;;

  clock)
    need_run "${2:-}"
    case ${3:-} in
      pre) value=2026-12-24T14:59:00.000Z ;;   # 공개(한국 시간 12-25 0시) 1분 전
      open) value=2026-12-24T15:00:00.000Z ;;  # 공개 정각
      after) value=2026-12-24T15:00:00.001Z ;; # 공개 1ms 뒤
      real) value= ;;
      ????-??-??T??:??:??.???Z) value=$3 ;;
      *) die "시각: pre|open|after|real 또는 밀리초까지 있는 UTC ISO(예 2026-12-24T14:59:59.999Z)" ;;
    esac
    write_clock "$value"
    echo "서버 시각 → ${value:-실제 시각}"
    ;;

  db)
    need_run "${2:-}"
    owns "$pid" || die "이 실행 디렉터리의 서버가 떠 있지 않습니다"
    file=$(db_file "$pid")
    [[ -n $file ]] || die "서버의 임시 SQLite를 찾지 못했습니다"
    "$(mise which node)" -e '
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(process.argv[1], { readOnly: true });
      for (const t of ["rooms", "participants", "decorations", "cards", "gifts", "retired_room_codes"]) {
        const { n } = db.prepare(`select count(*) as n from ${t}`).get();
        console.log(`${t} ${n}`);
      }
      const photos = db.prepare("select count(*) as n from photos where pixels is not null").get();
      console.log(`photos (active): ${photos.n}`);
      const removed = db.prepare("select count(*) as n from participants where removed_at is not null").get();
      console.log(`participants.removed ${removed.n}`);
    ' "$file"
    ;;

  stop)
    need_run "${2:-}"
    if [[ -n $pid ]] && kill -0 "$pid" 2>/dev/null && ! owns "$pid"; then
      echo "warn  server.pid의 PID $pid 는 이 실행 디렉터리의 서버가 아닙니다(명령줄 불일치). 그 PID에는 신호를 보내지 않습니다" >&2
    fi
    stop_server || die "서버를 끄지 못했습니다. clock·server.pid·port를 남겨 둡니다(다시 stop 가능): $run"
    rm -f "$run/clock" "$run/clock.next" "$run/server.pid" "$run/port"
    echo "정리 완료. 남긴 증거: $run/evidence, $run/server.log"
    ;;

  *)
    sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
