# 거실 움직임(벽난로 불빛·창밖 눈)

방 화면의 픽셀 거실에서 벽난로 안 불꽃 끝이 0.6초마다 조금씩 기울고 불티 두 점이 올라가며, 창 유리 안쪽(커튼·창틀·창살 뒤는 가림)에만 눈 몇 점이 한 칸씩 내려온다. 그림과 같은 128×144 격자·팔레트의 SVG 오버레이(`RoomAmbience`)이고 누르기·초점·낭독을 받지 않는다. 움직임은 CSS 애니메이션이라 거실이 3초마다 다시 읽혀도 오버레이는 다시 그리지 않고 요청도 보내지 않는다. 5초 넘게 계속되므로(WCAG 2.2.2) 거실 아래 안내 줄에 `움직임 멈추기`/`움직임 다시 켜기` 버튼이 있고, 선택은 그 브라우저에 기억한다(저장소가 막혀도 그 화면에서는 동작). 기기의 동작 줄이기가 켜져 있으면 처음부터 멈춰 있고 버튼은 `움직임 꺼짐(기기 설정)`으로 비활성이다. 멈춘 화면은 원래 그림에 눈 몇 점이 얹힌 정지 프레임이다.

## Sub-features

- `motion-scene` 오버레이가 거실 그림과 같은 자리·크기이고 `pointer-events: none`, `aria-hidden`이다. 바뀌는 칸은 창 유리와 벽난로 화구 안뿐이다.
- `motion-hit` 창문·트리·벽난로·선물·양말의 누르는 영역과 이름표 가운데를 짚으면 오버레이가 아닌 그 버튼이다. 터치로 대화창이 열리고 닫힌다.
- `motion-keyboard` Tab 순서에 오버레이가 없고, 거실 물건·양말 뒤에 `움직임 멈추기`가 온다. Enter/Space로 멈추고 켜며 초점은 버튼에 남는다.
- `motion-pause` 멈추면 모든 애니메이션이 `paused`이고 화면이 그대로다. 다시 켜면 `running`이고 화면이 바뀐다. 쓰기 요청이 없다.
- `motion-persist` 새로고침해도 멈춤 선택이 남는다. `localStorage`가 막힌 브라우저에서도 버튼은 그 화면에서 동작하고 오류가 없다.
- `motion-reduced` 동작 줄이기에서는 처음부터 정지, 버튼은 `움직임 꺼짐(기기 설정)` 비활성. 화면을 연 채 설정을 바꾸면 버튼과 화면이 함께 따라간다.
- `motion-long` 6초가 지나도 계속 움직인다(그래서 정지 버튼이 필요하다). 움직이는 동안 오버레이 DOM 변경 0, 요청은 기존 거실 다시 읽기(GET)뿐이다.

## How to get to it (user POV)

- 방 화면(`/rooms/<UUID>`)의 거실 그림: 창문 안 눈, 벽난로 안 불빛.
- 거실 그림 아래 `방 안의 물건을 눌러 살펴보세요.` 옆(좁으면 아래 줄) 버튼 `움직임 멈추기`/`움직임 다시 켜기`/`움직임 꺼짐(기기 설정)`.
- 기기 설정: macOS·iOS `손쉬운 사용 → 동작 줄이기`, Android `애니메이션 삭제`.

## Driving it with 시각 고정 서버와 Playwright(Chromium·WebKit)

Preconditions:

- `mise run build` 뒤 `run=$($H start <빈 포트>)`, `$H doctor "$run"` 모두 ok. 시각은 상관없다.
- playwright-core를 저장소 밖 임시 디렉터리에 설치한다: `pw=$(mktemp -d) && npm --prefix "$pw" i playwright-core@1.65.1 && (cd "$pw" && npx playwright-core install chromium webkit)`.

- **자동 여정.** `PLAYWRIGHT_CORE="$pw/node_modules/playwright-core" node .agents/skills/verify-tadaktadak/scripts/living-room-motion-engines.mjs http://127.0.0.1:<포트> "$run/evidence/motion" 2>&1 | tee "$run/evidence/living-room-motion-engines.log"`. Chromium·WebKit × 390×844·320×568마다 방장(터치)이 입장 화면 폼으로 방을 만들고 친구(키보드)가 입장 코드로 들어와 위 하위 기능을 모두 판정한다. 저장소 차단(`localStorage` 접근이 예외)과 동작 줄이기(`reducedMotion: "reduce"`, 실행 중 `emulateMedia`로 끄고 켜기)는 친구 쿠키를 복사한 새 컨텍스트로 본다. 마지막 줄 `N ok, 0 FAIL`이면 통과다.
- **움직임 판정 방법.** 거실 그림 요소만 캡처한 두 장을 픽셀 단위로 비교하고, 다른 픽셀을 그림 격자(128×144)로 옮겨 창 유리(x 16–54, y 20–52)·화구(x 32–46, y 85–97) 안인지 본다. 움직임은 1.3초 간격 캡처가 달라야, 정지는 2초(동작 줄이기는 2.5초) 간격 캡처가 같아야 한다. `document.getAnimations()`의 `playState`도 함께 본다.
- **캡처.** `<엔진>-<크기>-01-room.png`(방 첫 화면), `02-running`·`03-running-after-6s`(움직이는 거실), `04-paused`·`05-paused-after-reload`·`06-resumed`, `07-keyboard-paused`, `08`·`09` 저장소 차단, `10-reduced-motion`·`11-reduced-motion-room`. 코드가 보이는 대화창은 찍지 않는다.

## Gotchas

- 한 서버에서 방 4개·입장 4번을 쓴다. 다른 자동 여정과 합쳐 방 만들기 제한(시간당 10개)에 걸리면 서버를 새로 띄운다.
- 캡처 비교는 같은 크기·같은 배율에서만 의미가 있다. 초점 테두리나 hover가 그림 위에 있으면 움직임으로 잡히므로 캡처 전에 초점을 뺀다(스크립트가 한다).
- 멈춤은 `animation-play-state: paused`다. 동작 줄이기와 저장한 멈춤으로 새로 열면 첫 프레임(원래 그림 + 눈 몇 점)에서 멈춘다. 움직이다 멈추면 그 순간의 프레임에서 멈춘다.
- 헤드리스 WebKit은 `isMobile`을 받지 않는다. 터치는 `hasTouch`로만 켠다.
