# 방 정원과 양말

방장을 포함해 활성 참여자가 6명까지 입장한다. 만석에서는 초대 링크나 입장 코드를 쓰는 새 참여자에게 방이 가득 찼다고 안내한다. 같은 브라우저에서 이어 들어가거나 개인 코드로 다른 기기에 연결하면 기존 양말에 도착한다. 5명부터는 선반 아래 벽돌을 더한 그림에 짧고 긴 줄을 교대로 내리고, 이미 6명을 넘은 방의 나머지 양말은 그림 아래에서 연다.

## Sub-features

- `capacity-join` 마지막 자리에는 한 요청만 성공하고, 나머지는 409 `room_full`이다. 성공한 입장만 참여자, 개인 코드, 세션과 연결을 저장한다.
- `capacity-reentry` 만석과 기존 초과 방에서 기존 참여자를 유지한다. 활성 참여자가 5명 이하가 되면 새 입장을 받는다.
- `mantel-original` 1~4명에서 동작을 줄인 main과 같은 거실 그림, 양말, 물건 좌표 및 정지 장면을 본다.
- `mantel-expanded` 4→5→6→5→4와 기존 일곱 번째 양말을 확인한다. 한글과 이모지 최대 길이 이름 및 버튼 전체가 보이고 터치, Tab, Enter, Space와 닫은 뒤 초점 복귀가 작동한다.
- `mantel-actions` 친구 양말에서 카드를 쓰고, 내 양말에서 공개 전 잠김과 정각 이후 열람을 확인한다. 트리, 액자, 창문, 벽난로, 선물과 방 메뉴에서 대화창을 연다.

## How to get to it (user POV)

- 처음 화면의 `입장 코드로 들어가기` 또는 초대 링크로 들어간다. 기존 참여자는 `이어서 들어가기` 또는 `개인 코드로 다시 들어가기`를 쓴다.
- 방의 양말을 누른다. 내 양말은 받은 카드, 친구 양말은 카드 쓰기를 연다.
- 방장은 `참여자 N명`에서 참여자를 내보낸다. 활성 참여자 수에 따라 열린 방의 거실 그림이 바뀐다.

## Driving it with 로컬 Worker·D1과 Playwright

Preconditions:

- `mise run check`의 `room-flow.mjs`에서 6번째와 7번째, 마지막 자리 동시 요청, 실패 전후 DB 행 수, 재입장, 초과 방의 자리 반환을 확인한다. `room-management-flow.mjs`는 쓰기 직전의 코드 교체와 같은 세션의 선행 입장을 재현한다.
- 작업 기준 main 커밋의 빌드에서 `dist/client`를 따로 보관해 `MAIN_CLIENT`에 지정한다. 제품 빌드를 새로 만들고 `H=.agents/skills/verify-tadaktadak/scripts/clock.sh`를 설정한 뒤 `run=$($H start <빈 포트>)`와 `$H doctor "$run"`을 실행한다.
- [거실 움직임 검증](living-room-motion.md)의 저장소 밖 Playwright 설치를 사용한다. Chromium과 WebKit이 모두 필요하다.

```sh
PLAYWRIGHT_CORE="$pw/node_modules/playwright-core" mise exec -- node \
  .agents/skills/verify-tadaktadak/scripts/room-capacity-engines.mjs \
  "http://127.0.0.1:$(cat "$run/port")" "$run/evidence/capacity" "$run/clock" "$MAIN_CLIENT"
```

스크립트는 임시 서버에 방과 처음 4명의 참여자, 장식·선물 상자·픽셀 사진을 준비한다. 기준 main의 정적 파일을 별도 탭에만 제공하고 같은 방 API와 쿠키를 써서 비교한다. 5번째는 입장 코드, 6번째는 초대 링크를 쓰고 만석 안내는 두 입력 경로의 폼에서 확인한다. 기존 초과 방은 그 실행의 임시 SQLite에 일곱 번째 행을 넣어 재현한다. 양말에 실제 터치와 키보드 입력을 보내고 카드 작성·공개·열람, 방장 내보내기로 전환을 확인한다. 확장 그림 위 눈·불꽃·불티 6개 애니메이션의 재생과 멈춤도 본다. Chromium·WebKit 320×568·390×844 네 조합이 모두 `ok`이고 종료 코드 0이면 통과다.

## Gotchas

- 코드 화면을 캡처하면 초대 코드나 개인 코드가 보일 수 있다. 스크립트는 닫힌 거실과 좌표만 남긴다.
- 320×568에서는 확장 그림 아래 움직임 버튼으로 이동할 때 스크롤이 필요하다. 양말은 스크롤 전 화면에서 판정한다.
- 종료 후 `$H stop "$run"`으로 이 실행의 서버와 임시 SQLite를 정리한다. 캡처와 기하 기록은 `$run/evidence/capacity`에 남긴다.
