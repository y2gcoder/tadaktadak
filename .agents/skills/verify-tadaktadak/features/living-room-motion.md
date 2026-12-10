# 거실 움직임(벽난로 불빛·창밖 눈)

방 화면의 픽셀 거실에서 벽난로 안 불꽃 끝이 0.6초마다 조금씩 기울고 불티 두 점이 올라가며, 창 유리 안쪽(커튼·창틀·창살 뒤는 가림)에만 눈 몇 점이 한 칸씩 내려온다. 그림과 같은 128×144 격자·팔레트의 SVG 오버레이(`RoomAmbience`)이고 누르기·초점·낭독을 받지 않는다. 움직임은 CSS 애니메이션이라 거실이 3초마다 다시 읽혀도 오버레이는 다시 그리지 않고 요청도 보내지 않는다. 5초 넘게 계속되므로(WCAG 2.2.2) 거실 아래 안내 줄에 `움직임 멈추기`/`움직임 다시 켜기` 버튼이 있고, 선택은 그 브라우저에 기억한다(저장소가 막혀도 그 화면에서는 동작). 기기의 동작 줄이기가 켜져 있으면 처음부터 멈춰 있고 버튼은 `움직임 꺼짐(기기 설정)`으로 비활성이다. 멈춘 화면은 원래 그림에 눈 몇 점이 얹힌 정지 프레임이다.

## Sub-features

- `motion-scene` 오버레이가 거실 그림과 같은 자리·크기이고 `pointer-events: none`, `aria-hidden`이다. 바뀌는 칸은 창 유리와 벽난로 화구 안뿐이다.
- `motion-hit` 창문·트리·벽난로·선물·양말의 누르는 영역과 이름표 가운데를 짚으면 오버레이가 아닌 그 버튼이다. 터치로 대화창이 열리고 닫힌다.
- `motion-keyboard` Tab 순서에 오버레이가 없고, 거실 물건·양말 뒤에 `움직임 멈추기`가 온다. Enter/Space로 멈추고 켜며 초점은 버튼에 남는다.
- `motion-pause` `움직임 멈추기` 버튼은 44px 이상이고 터치·Enter·Space로 실제로 멈추고 다시 켠다. 멈추면 모든 애니메이션이 `paused`이고 화면이 그대로다. 다시 켜면 `running`이고 화면이 바뀐다. 쓰기 요청이 없다.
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
- **움직임 판정 방법.** 레이어(눈 느림·빠름, 왼쪽·오른쪽 불꽃 끝, 불티 둘)마다 `getAnimations()`가 하나이고 지속 시간이 0보다 크며 무한 반복인지, 상태가 `running`/`paused`인지 본다. 캡처는 그림(`img`) 상자만 찍고, 상자가 소수 좌표에 있어 캡처가 정수 경계로 넓어지는 만큼 원점을 보정해 128×144 칸의 가운데 픽셀을 읽는다. 움직임은 0.23초 간격으로, 레이어마다 남은 시작 지연 + 한 주기 중 가장 긴 시간(눈 느림 10.2초)에 0.3초를 더한 동안 찍은 캡처(로그의 `observedMs`·`cycleMs`·`count`)에서 왼쪽 불꽃 장면(`L`)·오른쪽 불꽃 장면(`R`)·원래 불꽃(`0`)이 모두 보이고, 불티 둘이 각각 나타났다 사라지고, 느린·빠른 눈이 각각 움직이며, 바뀐 칸이 창 유리 마스크·불꽃 칸·불티 길뿐이어야 한다. 정지는 0.5초 간격 5장이 같은 크기이고 픽셀까지 같아야 한다(크기가 다르면 실패). 새로고침·동작 줄이기로 처음부터 멈춘 화면은 원래 불꽃 그림이어야 한다. 창 유리 마스크(`clipPath`)는 원본 그림의 유리 색 칸과 칸마다 같아야 한다. 로그의 `frames`가 장면 순서다(예 `L.* 0*. R*.`: 불꽃 장면 뒤 두 글자는 불티 둘의 보임 여부).
- **요청과 Tab 순서.** 움직이는 7초 동안 요청은 `GET /api/rooms/:id`·`/gifts`·`/decorations` 다시 읽기뿐이어야 하고, 친구 키보드의 Tab 순서는 `창문`부터 정확히 창문→액자→트리→방장 양말→내 양말→벽난로→선물→`움직임 멈추기`여야 한다(선물 없는 방).
- **캡처.** `<엔진>-<크기>-01-room.png`(방 첫 화면), `02-running`·`03-running-after-6s`(움직이는 거실), `04-paused`·`05-paused-after-reload`·`06-resumed`, `07-keyboard-paused`, `08`·`09` 저장소 차단, `10-reduced-motion`·`11-reduced-motion-room`. 코드가 보이는 대화창은 찍지 않는다.

## Gotchas

- 한 서버에서 방 4개·입장 4번을 쓴다. 다른 자동 여정과 합쳐 방 만들기 제한(시간당 10개)에 걸리면 서버를 새로 띄운다.
- 캡처 비교는 같은 크기·같은 배율에서만 의미가 있다. 초점 테두리나 hover가 그림 위에 있으면 움직임으로 잡히므로 캡처 전에 초점을 뺀다(스크립트가 한다).
- 멈춤은 `animation-play-state: paused`다. 동작 줄이기와 저장한 멈춤으로 새로 열면 첫 프레임(원래 그림 + 눈 몇 점)에서 멈춘다. 움직이다 멈추면 그 순간의 프레임에서 멈춘다.
- 헤드리스 WebKit은 `isMobile`을 받지 않는다. 터치는 `hasTouch`로만 켠다.
- 이름 없는 `animation` 줄임 선언(`animation: 2.4s step-end infinite` 뒤 `animation-name`)은 배포 빌드의 CSS 압축(Lightning CSS)에서 `animation: none`으로 바뀐다. 개발 서버가 아니라 `mise run build` 결과로 판정한다. 이 결함은 레이어별 판정이 `왼쪽 불꽃:0/null/0`으로 잡는다.
- 고정 장수로 짧게 찍으면 정상 레이어를 놓친다. 새로고침 뒤 시각 0에서 다시 켜면 두 번째 불티는 지연 1.4초 + 주기의 40%(1.12초) 뒤에야 보인다. 관찰 시간은 `getAnimations()`의 지연·현재 시각·주기로 정한다.
- 일부만 다시 돌리려면 `MOTION_ENGINES=webkit MOTION_SIZES=320x568`처럼 준다(기본은 두 엔진·두 크기).
- 320×568에서는 움직임 버튼이 첫 화면 아래(약 80px)에 있다. 스크롤이나 Tab으로 닿는다. 스크립트는 `info` 줄로만 알린다.
- 고정 시각 서버에서 선물을 같은 시각에 여러 개 남기면 순서가 상자 ID로 갈린다. 선물이 있는 방으로 볼 때는 선물마다 시각을 옮긴다.
