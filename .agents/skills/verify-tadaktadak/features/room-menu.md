# 거실 방 메뉴

방 화면은 픽셀 거실 하나다. 거실 제목 줄 오른쪽의 방문 `처음 화면으로`와 제목 아래 방 메뉴 `초대하기`·`내 개인 코드`·`참여자 N명`이 휴대폰 첫 화면(320×568 포함)에 스크롤 없이 보인다. 메뉴는 거실 그림 밖에 있어 양말·트리·선물·창문·벽난로의 누르는 영역과 겹치지 않는다. 각 버튼은 거실 대화창과 같은 픽셀 틀의 대화창을 연다. 처음 초점은 세 대화창 모두 맨 위 `닫기`다. `닫기`·Esc·뒤로 가기·바깥 누르기로 닫으면 연 버튼으로 초점이 돌아간다. 터치로 눌러 버튼에 초점이 가지 않는 WebKit에서도 앱이 연 버튼을 기억해 돌려준다. 공유하는 방 입장 코드(금색 실선 칸)와 나만 쓰는 개인 코드(점선 칸, 처음엔 가림)는 서로 다른 대화창이다. 코드 바꾸기와 내보내기는 방장에게만 보이고, 확인 창은 메뉴 대화창 위에 열린다.

## Sub-features

- `menu-fold` 첫 화면에서 스크롤 없이 메뉴 세 개와 `처음 화면으로`가 보이고, 44px 이상이며 거실 그림과 겹치지 않는다. 거실 아래 별도 카드가 없다.
- `menu-fresh` 방을 만들거나 입장 코드로 막 들어온 직후에는 메뉴 아래 `개인 코드를 받았어요…` 안내와 `내 개인 코드` 버튼의 금색 점이 보인다. 재방문에는 없다.
- `menu-invite` `초대하기` 대화창: 4자리씩 띄운 방 입장 코드, `코드 복사`(#34 자리 고정), 방장만 `코드 바꾸기`, 일반에게는 `입장 코드는 방장만 바꿀 수 있어요.`
- `menu-invite-link` `초대 링크 공유`는 지원하는 기기의 공유 메뉴를 열고, `링크 복사`는 지원 여부에 관계없이 제공한다. 수신자는 자동으로 채워진 코드와 직접 적은 이름으로 입장한다.
- `menu-copy` 두 복사 버튼은 정상 클립보드, 권한 거부(`writeText` 거절), HTTP(`navigator.clipboard` 없음)에서 성공 문구를 보이면 실제 붙여넣기 값이 그 코드다. 대체 복사는 임시 입력란을 열린 대화창 안에 두고, 선택이 되지 않으면 실패 문구를 보인다.
- `menu-personal` `내 개인 코드` 대화창: 처음엔 가림, `보기`/`가리기`, 가린 채 `개인 코드 복사`, 공유하지 말라는 안내.
- `menu-people` `참여자 N명` → `함께 있는 사람 N명` 대화창: 방장·나 표시, 방장만 다른 참여자 `<이름> 님 내보내기`.
- `menu-focus` 터치(`닫기` 탭)와 키보드(Tab·Enter로 열고 Esc로 닫기) 모두 열고 닫을 수 있고, 닫으면 연 버튼으로 초점이 돌아간다. 확인 창의 첫 초점은 `취소`다. 확인 창에서 Esc·`취소`는 확인 창만 닫고 `코드 바꾸기`·`<이름> 님 내보내기`로 돌아간다. 코드를 바꾸면 `코드 바꾸기`로, 내보내면(버튼이 사라지므로) 대화창 제목 `함께 있는 사람 N명`으로 간다.
- `menu-door` `처음 화면으로`가 입장 화면으로 간다.
- `menu-regression` 메뉴를 쓴 뒤에도 친구 양말 → 카드 쓰기, 내 양말 → 받은 카드 보기, 트리 → 장식 달기, 선물 → 선물 남기기가 그대로다.

## How to get to it (user POV)

- 방 화면(`/rooms/<UUID>`) 거실 제목 아래 `방 메뉴`의 `초대하기`·`내 개인 코드`·`참여자 N명`.
- 거실 제목 줄 오른쪽 링크 `처음 화면으로`.
- 키보드: 방 화면에서 Tab 순서는 `처음 화면으로` → `초대하기` → `내 개인 코드` → `참여자 N명` → 거실 물건.

## Driving it with 시각 고정 서버와 헤드리스 Chrome

Preconditions:

- `mise run build` 뒤 `run=$($H start)`, `$H doctor "$run"` 모두 ok. 시각은 `pre`나 `real`이어도 된다.
- macOS: `export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`.

- **자동 여정(먼저 이것).** `node .agents/skills/verify-tadaktadak/scripts/room-menu-browsers.mjs http://127.0.0.1:5299 "$run/evidence/room-menu" 2>&1 | tee "$run/evidence/room-menu-browsers.log"`(`CDP_PORT` 기본 9335). 화면 크기마다 새 방을 입장 화면 폼으로 만들고 들어간다. 390×844는 방장 터치·일반 키보드, 320×568은 방장 키보드·일반 터치. 각 참여자마다 위 하위 기능 전부를 판정하고, 방장은 마지막에 코드 바꾸기(확인 창 Esc 포함)와 내보내기, 일반은 `처음 화면으로`·재방문·내보낸 뒤 `들어갈 수 없는 방`까지 본다. 모든 줄 `ok`, 마지막 줄 `방 메뉴 여정 N개 모두 통과`면 통과다.
- **엔진별 여정(Chromium·WebKit).** playwright-core를 저장소 밖 임시 디렉터리에 설치한다: `pw=$(mktemp -d) && npm --prefix "$pw" i playwright-core@1.65.1 && (cd "$pw" && npx playwright-core install chromium webkit)`. 방 만들기 제한(서버당 10개) 때문에 위 자동 여정과 다른 새 서버(`$H start`)에서 `PLAYWRIGHT_CORE="$pw/node_modules/playwright-core" node .agents/skills/verify-tadaktadak/scripts/room-menu-engines.mjs http://127.0.0.1:5299 "$run/evidence/engines" 2>&1 | tee "$run/evidence/room-menu-engines.log"`. 두 엔진·두 크기마다 방장 터치로 세 대화창 열고 닫기, 일반 키보드로 열고 Esc, 확인 창 Esc·취소·교체·내보내기 뒤 초점, 두 코드 × 정상·권한 거부·HTTP × 터치·키보드의 성공/실패 문구와 실제 붙여넣기 값(`ControlOrMeta+V`), 자리 고정을 본다. 마지막 줄 `N ok, 0 FAIL`이면 통과다.
- **캡처.** `<크기>-<역할>-<입력>-NN-<단계>.png`: `living-room-top`(첫 화면), `invite-copied`, `personal-masked`, `people`, 방장만 `rotate-confirm`·`rotated`·`removed`. 찍기 전에 화면의 방 입장 코드와 드러낸 개인 코드 글자를 `•`로 가리므로 공개해도 된다.
- **수동으로 볼 때.** chrome-devtools MCP `emulate` `viewport: "320x568x2,mobile,touch"`로 방 화면을 열고 `take_snapshot`에서 `navigation "방 메뉴"` 아래 버튼 세 개와 링크 `처음 화면으로`를 확인한다. 각 버튼을 눌러 `dialog` 이름(`초대하기`·`내 개인 코드`·`함께 있는 사람 N명`)과 첫 초점 `닫기`를 보고, `press_key` `Escape` 뒤 초점이 연 버튼인지 본다.

## Gotchas

- 대화창은 열 때만 그린다. 닫힌 상태에서는 `.room-code`·`.personal-code-value`가 DOM에 없다. 코드를 읽는 스크립트는 먼저 `초대하기`·`내 개인 코드`를 연다.
- 첫 초점은 대화창 맨 위 `닫기`다(대화창을 연 뒤 앱이 직접 옮긴다). 키보드로 `코드 복사`까지 가려면 Tab을 한 번 더 누른다. 방장 `참여자` 대화창에서 Enter만 누르면 닫힌다(내보내기에 초점이 먼저 가지 않게 한 것).
- 서버마다 방 만들기는 10번까지다. 자동 여정 두 개(각 4개)와 엔진별 여정(4개)을 한 서버에서 이어 돌리면 429로 멈춘다. 여정마다 `$H stop` → `$H start`로 새 서버를 쓴다.
- 새로 연 페이지는 Galmuri 글꼴이 늦게 들어와 버튼 폭이 바뀐다. 자리 고정 판정은 `document.fonts.ready` 뒤에 잰다.
- 대체 복사를 확인할 때 `navigator.clipboard.readText()`로 읽으면 안 된다. 실제 붙여넣기(편집 명령·단축키)로 이전 값과 비교해야 거짓 성공을 잡는다.
- 헤드리스 Chrome의 터치 에뮬레이션은 탭한 자리에 파란 강조를 잠깐 남긴다. 캡처에 보이는 파란 사각형은 앱 화면이 아니다.
- 390×844에서 거실 섹션은 세로 가운데 정렬이라 위에 빈 공간이 있다. 메뉴 판정은 화면 안에 있는지로 하고 절대 위치를 비교하지 않는다.
- 내보낸 뒤에는 되돌릴 수 없다. 스크립트는 화면 크기마다 새 방을 쓴다.

## 초대 링크 검증

위 엔진별 여정과 같은 Playwright 설치를 사용한다. 가짜 Sentry 수집기를 쓰는 빌드를 만들고 빈 포트에 새 서버를 띄운다.

```sh
H=.agents/skills/verify-tadaktadak/scripts/clock.sh
VITE_SENTRY_DSN=https://1234567890abcdef1234567890abcdef@sentry.invalid/63 \
  VITE_APP_RELEASE=room-create-browser-test mise run build
run=$($H start 5655)
$H doctor "$run"
PLAYWRIGHT_CORE="$pw/node_modules/playwright-core" mise exec -- node \
  .agents/skills/verify-tadaktadak/scripts/invite-link-engines.mjs \
  http://127.0.0.1:5655 "$run/evidence/invite" "$run/server.log"
$H db "$run"
$H stop "$run"
```

- Chromium·WebKit 각각 390×844 터치와 320×568 키보드에서 공유 API에 사용자 활성화와 정해진 제목·URL만 들어오는지, 취소 시 안내가 나타나지 않는지, 메뉴 열기 실패 시 복사 안내가 나오는지 본다.
- 공유 미지원, 클립보드 권한 거부, HTTP와 같이 Clipboard API가 없는 상태를 주입해 실제 붙여넣기 값이 링크와 같은지 본다. 정상 복사도 같은 방법으로 판정한다.
- 별도 쿠키 저장소에서 링크를 열면 코드만 채워지고 입장 구역으로 초점이 오며, 이름을 적고 제출하기 전에는 입장 요청이 없어야 한다. 입장 뒤 뒤로 가기, 같은 문서에서 링크 다시 열기, 같은 참여자로 입장하기, 형식 오류, 코드 교체 뒤 이전 링크 거절·새 링크 입장, 수동 입장을 확인한다.
- 요청 URL·Referer·로컬 서버 로그·가짜 Sentry 수집 요청에 코드가 없어야 한다. 일반 이동 중에는 Sentry 전송이 없고, 방 만들기 연결을 끊어 보낸 이벤트에도 URL·이름·인증값이 없어야 한다. 화면 캡처에서는 코드 영역을 가린다. 네 조합이 모두 통과하고 임시 DB에 방 4개, 참여자 16명, 이전 코드 4개가 남으면 통과다. 기기 공유 호출은 대역으로 확인하며 실제 카카오톡·iPhone·운영 판정은 별도로 기록한다.
