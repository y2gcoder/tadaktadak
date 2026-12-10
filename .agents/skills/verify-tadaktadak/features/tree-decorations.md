# 트리 장식

참여자는 거실의 트리를 눌러 `장식 달기`로 꾸미기 창을 열고, 방울·별·종·하트를 트리 위에 단다. 자기가 단 장식만 골라 옮기거나 뗄 수 있고, 같은 방을 보고 있는 다른 참여자에게 몇 초 안에 보인다.

## Sub-features

- `deco-add` 장식 모양을 고르고 트리 위를 눌러 단다.
- `deco-dense` 두 사람이 여섯 칸 간격으로 단 네 가지 모양을 구분하고, 겹친 터치 영역에서 가까운 내 장식을 고른다. 같은 자리에 포개진 내 장식은 선택 뒤 `겹친 다음 장식 고르기`로 고른다.
- `deco-move` 내 장식을 골라 다른 자리를 누르거나 끌어 옮긴다.
- `deco-remove` 내 장식을 골라 `떼기`.
- `deco-sync` 다른 참여자의 열린 거실에 4초 안에 반영된다.
- `deco-own-only` 다른 사람의 장식은 고를 수 없고, API로 옮기거나 떼면 403.
- `deco-outside` 트리 밖을 누르면 `초록 트리 위를 눌러 주세요.`
- `deco-keyboard` 키보드만으로 달기·옮기기·떼기(Tab, 방향키, Enter, Delete).

## How to get to it (user POV)

- 거실의 `트리` 버튼 → 대화창 `장식 달기` → `트리 꾸미기` 창.
- 꾸미기 창의 `달 장식 고르기` 그룹(`방울`·`별`·`종`·`하트`, `aria-pressed`)과 트리 칸 `장식을 달 자리 고르기`.
- 내 장식 버튼(이름 `내 방울` 등) → `고른 장식` 그룹의 `떼기`·`선택 해제`.
- `다 꾸몄어요`로 창을 닫는다.

## Driving it with 작업 공간 브라우저와 decoration-browsers.mjs

Preconditions:

- 시각 고정 서버 healthy, 시각 `real`. 장식에는 시각 경계가 없다.
- `owner`·`friend`가 같은 방에 있다([입장과 재입장](./entry-reentry.md)의 방 만들기·코드로 들어가기까지).

- **꾸미기 창 열기.** `owner`에서 `트리` → `장식 달기`. 제목 `트리 꾸미기`, 트리 칸 `장식을 달 자리 고르기`, `달 장식 고르기` 그룹이 보인다.
- **달기.** `별`을 누른 뒤 트리 칸의 초록 부분을 누른다. 상태 문구가 `…달았어요`로 바뀌고 `내 별` 버튼이 생긴다. `$H db`의 `decorations`가 1 늘어난다.
- **다른 참여자 반영.** `friend` 거실을 열어 둔 채 기다린다. 4초 안에 트리 위에 장식이 보인다(`friend`의 꾸미기 창에서는 그 장식이 버튼이 아니다).
- **옮기기.** `owner`에서 `내 별`을 누르고 트리의 다른 자리를 누른다. `…옮겼어요.` 문구. `friend` 화면에서도 4초 안에 자리가 바뀐다. 행 수는 그대로다.
- **떼기.** `내 별` → `떼기`. `…뗐어요.` 문구, `friend`에서 4초 안에 사라지고 `decorations`가 1 준다.
- **트리 밖.** 트리 칸의 초록이 아닌 곳을 누른다. `초록 트리 위를 눌러 주세요.`가 보이고 행 수는 그대로다.
- **자동 두 브라우저 측정.** 서로 다른 쿠키 저장소의 브라우저들로 두 브라우저 사이 실제 갱신 시각과 모바일 터치·키보드 조작을 잰다. Chrome·Chromium은 `CHROME_PATH`로 지정하거나 PATH의 `google-chrome`·`chromium`을 쓴다. 키보드 조작·남의 장식 거절·동시 저장·연결 끊김 복구·다른 기기 세션까지 한 번에(캡처 디렉터리를 먼저 만든다): `mkdir -p "$run/evidence/decoration-browsers" && mise exec -- node scripts/decoration-browsers.mjs http://127.0.0.1:5299 "$run/evidence/decoration-browsers" 2>&1 | tee "$run/evidence/decoration-browsers.log"`. 모든 줄이 `ok`이고 마지막에 측정값 JSON이 나오면 통과다. 측정값(저장→상대 화면 ms)을 PR에 옮긴다.
- **촘촘한 배치.** 빈 임시 방에서 `mkdir -p "$run/evidence/dense" && mise exec -- node scripts/decoration-browsers.mjs http://127.0.0.1:5299 "$run/evidence/dense" --dense`. 320×568·390×844에서 두 사람이 두 색으로 팔레트의 네 모양을 6칸 간격으로 직접 달고, 거실·꾸미기 그림의 중심과 크기를 재방문 뒤 잰다. 44px 영역의 모서리와 겹친 구간을 탭하고 끌어 가까운 장식을 고르기, 드래그로 포갠 뒤 동일 좌표에서 선택을 바꿔 떼기, Tab·Enter·방향키·Delete로 옮기고 떼기, 상대 화면의 제거 반영이 모두 `ok`여야 한다.
- **API 경계.** `mise run smoke`의 `scripts/decoration-flow.mjs`가 같은 장식 ID 재전송·늦게 온 옛 이동·ETag 304·다른 방/출처 거절을 본다. ETag를 보낸 재조회는 같은 ID 재전송 뒤 304이며, 달기·옮기기·떼기 뒤 200과 새 목록이어야 한다. 시간 제한과 재시도 순서는 `mise run test`의 `test/decoration-sync.test.ts`.
- **장식 한도.** `scripts/room-management-flow.mjs`에서 한 참여자의 두 기기가 여섯 번째 자리를 동시에 요청하면 한 장식만 저장된다. 같은 ID 재전송과 옮기기는 그 상태에서도 되며, 하나를 떼면 새로 달 수 있다. `gift-engines.mjs`는 6인 방에서 일곱 번째 새 장식의 안내를 두 화면에서 확인한다.

## Gotchas

- 반영은 3초 재조회다. 고정 sleep 대신 상대 화면의 장식 수·자리가 바뀌길 기다리고 4초를 넘기면 `FAIL`.
- 거실이 백그라운드 탭이면 재조회가 멈출 수 있다. 상대 브라우저 페이지를 앞에 두거나 `visibilityState`가 `visible`인지 확인한다.
- `decoration-browsers.mjs`는 기기 시계를 7일 앞당기는 단계가 있다. 같은 서버로 이어서 다른 여정을 돌리지 말고 새로 `start`한다.
- 방울 등 모양 이름은 스냅샷에 한글(`방울`·`별`·`종`·`하트`)로 나온다. 영문 kind(`ball`)로 찾지 않는다.
