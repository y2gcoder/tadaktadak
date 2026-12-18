---
name: verify-tadaktadak
description: 타닥타닥(모바일 우선 픽셀 겨울 거실 웹앱)을 실제 브라우저와 로컬 Worker로 띄워 사용자 여정을 증명한다. 방 입장·개인 코드 재입장, 트리 장식, 카드·선물의 가상 자정(한국 시간 2026-12-25 0시) 전후, 방장 관리를 화면에서 확인하거나, 변경이 실제 앱에서 동작하는지 증거(캡처·스냅샷·DB 행 수·판정 기록)를 남겨야 할 때 쓴다.
---

# 타닥타닥 검증

타닥타닥은 React 화면과 API를 한 Cloudflare Worker로 내고 D1(SQLite)에 저장한다. 사용자가 만지는 면은 휴대폰 세로 화면의 웹 UI다. 화면 경로는 `/`(입장)와 `/rooms/<방 UUID>`(방) 둘뿐이고, 나머지는 `/api/*`다. 이 스킬은 저장소에 이미 있는 검증 경로를 어떤 순서로, 어떤 판정으로 쓰는지 정한다. 기능별 조작 경로와 판정은 [features/README.md](features/README.md)에서 고른다.

모든 명령은 저장소 루트에서 실행한다. 아래 `H`는 이 스킬의 helper다.

```sh
H=.agents/skills/verify-tadaktadak/scripts/clock.sh
```

## 어느 경로를 쓰나

| 확인할 것 | 경로 | 서버 |
|---|---|---|
| API 여정·권한·경계 전체(PR CI와 같음) | `mise run check` 또는 `mise run build && mise run smoke` | smoke가 직접 띄우고 끈다(127.0.0.1:5199, 임시 D1) |
| 카드 마감·공개 경계만 단독 재현 | `mise exec -- node scripts/card-flow.mjs` | 서버 없음(빌드 안 한 Worker 핸들러 + 메모리 SQLite) |
| 화면에서 자정 전후(카드·선물) | `$H start` → 브라우저 → `$H clock` → `$H stop` | 시각 고정 서버 `scripts/clock-server.mjs`(127.0.0.1:5299, 임시 SQLite) |
| 카드 자정·입장 화면 두 여정을 한 번에(PR CI와 같음) | `mise run build && pnpm verify:browser` | 스크립트가 시각 고정 서버(5299, `VERIFY_BROWSER_PORT`)를 띄우고 끈다. 증거는 마지막에 출력한 실행 디렉터리 |
| 카드 두 브라우저 여정(입장 화면부터, 자동) | `node .agents/skills/verify-tadaktadak/scripts/card-browsers.mjs <base> <clock-file> <증거-디렉터리>` | 위 시각 고정 서버 |
| 입장 화면 처음 방문·재방문, 320×568·390×844(자동) | `node .agents/skills/verify-tadaktadak/scripts/entry-browsers.mjs <base> <증거-디렉터리>` | 위 시각 고정 서버(시각은 건드리지 않는다) |
| 첫 입장 환영창, 복사·건너뛰기·재입장(Chromium·WebKit) | [첫 입장 환영창 검증](features/entry-reentry.md#첫-입장-환영창-검증)의 `welcome-engines.mjs` | 위 시각 고정 서버 |
| 카카오톡 인앱 재입장: 첫 입장 전 이동·개인 코드로 기본 브라우저 잇기·충돌·분실·내보내기(Chromium·WebKit) | [카카오톡 인앱 재입장 검증](features/entry-reentry.md#카카오톡-인앱-재입장-검증)의 `kakao-reentry-engines.mjs` | 위 시각 고정 서버 |
| 카드·선물 작성 화면(크기·입력 방식·키보드 근사·재전송·마감 레이아웃, 자동) | `node .agents/skills/verify-tadaktadak/scripts/compose-browsers.mjs <base> <clock-file> <증거-디렉터리>` | 위 시각 고정 서버 |
| 작성 창 작은 화면을 WebKit·Chromium에서(자동) | `PLAYWRIGHT_CORE=<playwright-core 디렉터리> node .agents/skills/verify-tadaktadak/scripts/compose-engines.mjs <base> <clock-file> <증거-디렉터리>` | 위 시각 고정 서버 |
| 선물 두 브라우저 여정(자동) | `node scripts/gift-browsers.mjs <base> <clock-file> <캡처-디렉터리>` | 위 시각 고정 서버 |
| 선물함 Chromium·WebKit 자정·개봉·목록 갱신(자동) | `PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/gift-engines.mjs <base> <clock-file> <증거-디렉터리>` | 위 시각 고정 서버(새로 띄운 것) |
| 거실 방 메뉴(초대·개인 코드·참여자·방문, 방장·일반, 두 화면 크기, 자동) | `node .agents/skills/verify-tadaktadak/scripts/room-menu-browsers.mjs <base> <증거-디렉터리>` | 위 시각 고정 서버 |
| 거실 방 메뉴 Chromium·WebKit 초점·복사(자동, playwright-core 임시 설치) | `PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/room-menu-engines.mjs <base> <증거-디렉터리>` | 위 시각 고정 서버(새로 띄운 것) |
| 초대 링크 송신·수신, 복사·교체·입장·관측 비노출(Chromium·WebKit, 자동) | [초대 링크 검증](features/room-menu.md#초대-링크-검증)의 `invite-link-engines.mjs` | 가짜 Sentry DSN을 넣은 빌드와 새 시각 고정 서버 |
| 사진 액자 Chromium·WebKit 390×844·320×568(자동) | [사진 액자 검증](features/photo-frame.md)의 `photo-engines.mjs` | 시각 고정 서버와 합성 샘플 |
| 거실 불빛·눈 움직임, 멈춤·동작 줄이기 Chromium·WebKit(자동, playwright-core 임시 설치) | `PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/living-room-motion-engines.mjs <base> <증거-디렉터리>` | 위 시각 고정 서버(새로 띄운 것) |
| 거실 게임 화면: 걷기·카메라·물건 모두 살펴보기·나가는 곳·처음 안내, 터치와 키보드(Chromium·WebKit × 두 크기 × 2·6명, 자동) | `PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/game-room-engines.mjs <base> <증거-디렉터리>` | 위 시각 고정 서버(새로 띄운 것) |
| 장식 두 브라우저 갱신 시각(자동) | `node scripts/decoration-browsers.mjs <base> <캡처-디렉터리>` | 위 시각 고정 서버(시각 파일은 비워 둔다) |

`mise run dev`(5173)는 개발 DB `.wrangler/state`를 쓰므로 검증에 쓰지 않는다. 사용자가 띄워 둔 서버도 몰기 전에 묻는다.

## Launch

1. 환경 점검: `mise run doctor`. `도구`·`비밀값 보호`가 ok여야 한다. 1Password 경고는 검증에 상관없다. `의존성이 없습니다`면 `mise exec -- pnpm install --frozen-lockfile`.
2. 빌드: `mise run build`. 시각 고정 서버와 smoke preview는 `dist/`를 그대로 쓰므로 코드를 바꿀 때마다 다시 빌드한다.
3. 시각 고정 서버:

   ```sh
   run=$($H start)        # 다른 포트: $H start 5300
   echo "$run"            # 실행 디렉터리. 이후 모든 명령에 넘긴다
   ```

   `start`는 포트가 비었는지 먼저 보고(누가 쓰면 실패하고 그 프로세스는 건드리지 않는다), 마이그레이션을 모두 적용한 빈 임시 SQLite로 서버를 띄운 뒤 로그에 주소가 찍히고 `/api/health`가 응답할 때 실행 디렉터리 경로를 출력한다. 준비가 끝난 상태다(시드 데이터는 없다. 방은 여정에서 만든다).

실행 디렉터리(`${TADAK_VERIFY_ROOT:-$TMPDIR/tadak-verify}/run-<시각>-<pid>/`):

| 파일 | 뜻 |
|---|---|
| `clock` | 서버 시각. 비어 있으면 실제 시각. 요청마다 읽는다 |
| `server.pid`, `port` | 이 helper가 띄운 서버. stop이 지운다 |
| `server.log` | 요청 줄(메서드·경로·상태). 본문·쿠키는 남지 않는다. stop 뒤에도 남는다 |
| `evidence/` | 캡처·스냅샷·판정 기록. stop 뒤에도 남는다 |

## Doctor

뭔가 이상하면 몰기 전에 먼저 돌린다. 읽기 전용이다.

```sh
$H doctor "$run"
```

모든 줄이 `ok`면 이 인스턴스를 몰아도 된다: 띄운 PID가 살아 있고, 포트를 듣는 프로세스가 그 PID이며, `/api/health`가 `ok: true`와 `d1.ok`를 주고, 제공하는 `index.html`이 현재 `dist/client/index.html`과 같고(최신 빌드), DB가 `.wrangler/state`가 아닌 임시 `tadak-clock.*/d1.sqlite`다. 마지막 `info` 줄이 현재 서버 시각이다. `FAIL`이면 그 인스턴스는 `$H stop "$run"`으로 끄고 Launch부터 다시 한다.

## Drive

### 시각

```sh
$H clock "$run" pre     # 2026-12-24T14:59:00.000Z  공개 1분 전(카드 전송 가능, 카드·선물 잠김)
$H clock "$run" open    # 2026-12-24T15:00:00.000Z  공개 정각(카드 전송 마감, 카드·선물 열림)
$H clock "$run" after   # 2026-12-24T15:00:00.001Z  1ms 뒤
$H clock "$run" real    # 실제 시각으로
$H clock "$run" 2026-12-24T14:59:59.999Z   # 임의 시각(밀리초까지 있는 UTC)
```

서버만 시각을 바꾼다. 브라우저 시계는 그대로다. 열린 거실은 3초마다 다시 읽으므로 시각을 바꾼 뒤 4초 안에 화면이 바뀌어야 한다.

### 브라우저

- 참여자마다 쿠키 저장소를 분리한다. 같은 브라우저에서 둘을 몰면 같은 세션이 된다.
  - Claude Code: chrome-devtools MCP `new_page`에 참여자별 `isolatedContext`(예 `owner`, `friend`)를 준다. `The browser is already running for …chrome-profile`이 나오면 다른 세션이 그 프로필을 쓰는 중이다. 그 브라우저를 끄지 말고 아래 자동 스크립트(자기 Chrome과 임시 프로필을 따로 띄운다)로 몬다.
  - 그 밖의 브라우저: 한 사람은 `http://127.0.0.1:5299`, 다른 사람은 `http://localhost:5299`로 연다(출처가 달라 쿠키가 갈린다).
- 휴대폰 화면: 기본 390×844(터치), 작은 화면 320×568. chrome-devtools MCP는 `emulate`의 `viewport: "390x844x2,mobile,touch"`.
- 방을 만들거나 새 참여자로 들어가면 환영창에서 `거실 둘러보기`를 누르고, 이어 뜨는 조작 안내에서 `알겠어요`를 눌러 거실 조작을 시작한다.
- 요소는 접근성 이름으로 고른다. 스냅샷(`take_snapshot`)의 역할·이름이 기준이다. 좌표·탭 순서에 기대지 않는다. 주요 손잡이:
  - 입장 화면: 제목 `타닥타닥`, 구역 `새 방 만들기`·`입장 코드로 들어가기`·`개인 코드로 다시 들어가기`·`이어서 들어가기`, 입력 `방에서 쓸 이름`·`방 입장 코드 (숫자 8자리)`·`내 개인 코드 (영문·숫자 12자리)`, 버튼 `방 만들기`·`들어가기`·`내 양말 찾기`.
  - 방 화면: 거실은 걷는 게임 화면이라 물건·양말 버튼이 없다. 방향 패드 `위로 걷기`·`아래로 걷기`·`왼쪽으로 걷기`·`오른쪽으로 걷기`로 물건 앞까지 걸어 A 버튼 `A 살펴보기 · <이름>`을 누른다(키보드는 방향키·WASD와 Space·Enter, Esc). 이름은 `창문`·`액자`(창 `사진 액자`)·`트리`·`벽난로`·`선물`(선물이 있으면 `선물 N개`)·`<이름>의 양말`(내 것은 `<이름>의 양말 (나)`)·가구·`밖으로`(현관 매트에서 아래, A면 창 없이 앞마당으로 나간다). 마당(`.winter-room__viewport[data-map="yard"]`)의 이름은 `현관문`(A면 거실 매트로)·`장작더미`·`눈사람`·`가로등`·`우체통`·`대문`(창 `대문`, 버튼 `나가기`·`닫기`). 길 찾기는 `scripts/game-room.mjs`([거실 게임 화면](features/game-living-room.md)). 거실을 처음 연 브라우저에는 조작 안내 `거실 둘러보는 법`이 뜨고 `알겠어요`로 닫는다. 대화창 버튼 `카드 쓰기`·`받은 카드 보기`·`장식 달기`·`선물 남기기`·`선물함 보기`(공개 전)·`선물 열어 보기`(공개 뒤)·`닫기`. 거실 제목 줄의 링크 `처음 화면으로`(방문), 제목 아래 `방 메뉴`의 버튼 `초대하기`·`내 개인 코드`·`참여자 N명`. 각 버튼은 같은 이름의 대화창(`참여자 N명`은 `함께 있는 사람 N명`)을 열고 맨 위에 `닫기`가 있다. `초대하기` 대화창: `방 입장 코드`, 버튼 `코드 복사`, 방장만 `코드 바꾸기`. `내 개인 코드` 대화창: `보기`/`가리기`, `개인 코드 복사`. `함께 있는 사람 N명` 대화창: 방장만 `<이름> 님 내보내기`.
- 자동 스크립트(`scripts/card-browsers.mjs`, `scripts/entry-browsers.mjs`, `scripts/compose-browsers.mjs`, 저장소의 `gift-browsers.mjs`·`decoration-browsers.mjs`)는 헤드리스 Chrome을 임시 프로필로 직접 띄우고 끝나면 지운다. macOS: `export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`. 동시에 돌리면 `CDP_PORT`를 서로 다르게 준다(기본 9336·9338·9337. 카드·입장 화면 스크립트는 `scripts/chrome-group.mjs`로 Chrome이 빈 포트를 고르게 하고 자기 프로세스 그룹으로 띄워 필요 없다). `card-browsers.mjs`와 `entry-browsers.mjs`는 입장 화면의 폼부터 화면으로 조작한다. `compose-browsers.mjs`·`gift-browsers.mjs`·`decoration-browsers.mjs`는 방 만들기·입장을 페이지 안 `fetch`로 하므로 입장 화면 증명은 따로 한다.

### 서버 쪽 결과

```sh
$H db "$run"     # rooms·participants·decorations·cards·gifts·retired_room_codes 행 수, 활성이 있는 사진 행 수, 내보낸 참여자 수
```

읽기 전용이고 수만 출력한다(본문·코드 없음). 조작 전후로 찍어 행이 늘었는지(카드·선물 저장, 장식) 또는 그대로인지(마감 뒤 거절) 확인한다.

## Evidence

모든 증거는 `"$run/evidence/"`에 둔다. 저장소에 커밋하지 않는다.

- `journey.md`: 커밋(`git rev-parse --short HEAD`), 서버(시각 고정 서버·포트), 브라우저와 화면 크기, 실행한 여정과 기능 ID, 단계별 서버 시각, 단계별 `ok`/`FAIL`/`미실행`과 이유.
- 단계마다 조작 직전·직후의 접근성 스냅샷(`NN-<참여자>-<단계>.txt`)과 캡처(`NN-<참여자>-<단계>.png`). 끝 화면만이 아니라 누른 것과 그 결과를 함께 남긴다.
- `db-<단계>.txt`: `$H db "$run"` 출력. 화면에 보인 것과 서버에 저장된 것이 같은지 본다.
- 자동 스크립트 출력은 `... 2>&1 | tee "$run/evidence/<script>.log"`, 캡처 디렉터리는 `"$run/evidence/<script>"`. 저장소의 `gift-browsers.mjs`·`decoration-browsers.mjs`는 캡처 디렉터리를 만들지 않으니 `mkdir -p`를 먼저 한다(없으면 첫 캡처에서 ENOENT로 실패한다).

증명 기준:

- 실제 사용자 경로를 탄다. 화면에서 누르고 입력한다. 검증 전용 API나 내부 상태 설정으로 건너뛰지 않는다. 서버 시각만 예외로 `clock` 파일로 바꾼다(Worker에는 시각을 받는 경로가 없고, 이 서버는 배포물에 들어가지 않는다).
- 보이는 화면과 부수 효과를 같이 확인한다: 저장은 `db` 행 수, 거절은 화면의 오류 문구와 행 수 그대로, 다른 참여자에게 보이는지는 그 참여자의 브라우저.
- 숨김 판정(공개 전 카드 수·본문·보낸 사람)은 화면과 응답 둘 다 본다. 응답은 브라우저 네트워크 패널(chrome-devtools MCP `list_network_requests`/`get_network_request`)의 `/api/rooms/<id>/cards`·`/gifts` 본문.
- 실패하면 그 순간의 스냅샷·캡처·`server.log`를 남기고 `FAIL`로 적는다. 여정을 줄이거나 판정을 바꿔 통과시키지 않는다.
- 공개 GitHub(PR·이슈·커밋)에는 판정과 요약만 쓴다. 로컬 절대 경로, 사용자명, 쿠키, 방 입장 코드, 개인 코드를 쓰지 않는다. `초대하기` 대화창이나 `보기`를 누른 `내 개인 코드` 대화창이 찍힌 캡처는 코드 글자를 가리지 않았으면 올리지 않는다(`room-menu-browsers.mjs`는 찍기 전에 가린다).

## Cleanup

```sh
$H stop "$run"
```

이 helper가 띄운 PID에만 SIGTERM을 보내고, 끝날 때까지 기다리고, 서버의 임시 SQLite가 지워졌는지 확인한 뒤 `clock`·`server.pid`·`port`만 지운다. `server.log`와 `evidence/`는 남기고 그 경로를 출력한다. 프로세스 이름으로 죽이지 않는다. 다른 프로세스가 포트를 듣고 있으면 경고만 하고 건드리지 않는다.

- chrome-devtools MCP로 연 검증 페이지는 `close_page`로 닫는다(마지막 한 페이지는 닫을 수 없으니 `about:blank`로 둔다).
- 자동 스크립트는 자기가 띄운 Chrome과 임시 프로필을 스스로 지운다.
- smoke는 자기 서버와 임시 D1을 스스로 지운다.
- 시스템 임시 디렉터리에 `tadak-clock.*`가 남아 있으면 SIGTERM 없이 끝난 다른 clock-server의 흔적이다. 이 실행이 만든 것이 아니면 지우지 않는다(`stop`은 자기 서버의 것이 지워졌는지 확인한다).
- 남은 실행 디렉터리 찾기: `ls "${TADAK_VERIFY_ROOT:-$TMPDIR/tadak-verify}"`. `server.pid`가 남은 디렉터리는 stop하지 않은 것이다. 그 PID가 아직 살아 있으면 `$H stop <그 디렉터리>`.
- 증거가 더 필요 없으면 실행 디렉터리를 통째로 지운다. 이건 사람이 판단한다.

## Helpers

- `scripts/clock.sh` — `start [port]`, `doctor <run>`, `clock <run> pre|open|after|real|<ISO>`, `db <run>`, `stop <run>`. 인자 없이 실행하면 사용법을 출력한다. `mise`, `lsof`, `curl`, `ps`가 필요하다(macOS·일반 Linux에 있다). doctor·db·stop은 `server.pid`의 명령줄이 `scripts/clock-server.mjs <port> <run>/clock`인지 확인하고, 아니면 아무것도 끄지 않고 실패한다. 시각 파일은 임시 파일에 쓰고 rename으로 바꾼다.
- `scripts/room-menu-browsers.mjs` — 거실 방 메뉴 여정. 사용법은 [features/room-menu.md](features/room-menu.md). 증거 디렉터리를 스스로 만들고, 모든 줄이 `ok`면 종료 코드 0.
- `scripts/room-menu-engines.mjs` — 같은 메뉴의 Chromium·WebKit 초점 복귀와 복사 경로별 실제 붙여넣기 값. playwright-core는 저장소 의존성이 아니므로 임시 디렉터리에 설치해 `PLAYWRIGHT_CORE`로 준다([features/room-menu.md](features/room-menu.md)).
- `scripts/living-room-motion-engines.mjs` — 거실 불빛·눈 움직임(#59)의 위치·누르기·키보드·멈춤·기억·동작 줄이기를 Chromium·WebKit 두 크기에서 캡처 픽셀 비교로 판정한다. 사용법은 [features/living-room-motion.md](features/living-room-motion.md). 모든 줄이 `ok`면 종료 코드 0.
- `scripts/game-room.mjs` — 거실 게임 화면을 모는 공용 손잡이. 지도 모델로 길을 찾아 물건 앞까지 걷는 `walkTo`(하네스 무관), Playwright 터치·키보드 드라이버, `examine`, 조작 안내 닫기. 거실 물건을 여는 모든 스크립트가 쓴다.
- `scripts/game-room-engines.mjs` — 거실 게임 화면 여정. 사용법과 판정은 [features/game-living-room.md](features/game-living-room.md). 모든 줄이 `ok`면 종료 코드 0.
- `scripts/compose-browsers.mjs` — 카드·선물 작성 화면 여정(#37). 사용법과 판정은 [features/cards-midnight.md](features/cards-midnight.md). 증거 디렉터리를 스스로 만들고, 모든 줄이 `ok`면 종료 코드 0.
- `scripts/compose-engines.mjs` — 작성 창 작은 화면 판정을 Playwright로 WebKit·Chromium에서 같은 순서로 본다. playwright-core는 저장소 의존성이 아니다. 저장소 밖 디렉터리에 설치하고(게시 7일 지난 판, 브라우저는 `node <그 디렉터리>/node_modules/playwright-core/cli.js install webkit chromium`) 그 `node_modules/playwright-core` 경로를 `PLAYWRIGHT_CORE`로 넘긴다. 모든 줄이 `ok`면 종료 코드 0.
- `scripts/card-browsers.mjs` — 카드 자정 두 브라우저 여정. 사용법은 [features/cards-midnight.md](features/cards-midnight.md). 증거 디렉터리를 스스로 만들고, 모든 줄이 `ok`면 종료 코드 0.
- `scripts/gift-engines.mjs` — 320×568·390×844 Chromium·WebKit에서 선물함의 자정·포장·개봉과 접근성 트리를 확인한다. [선물과 자정](features/gifts-midnight.md)에 실행 방법과 판정이 있다.
- `scripts/chrome-group.mjs` — 카드·입장 화면 스크립트가 함께 쓰는 Chrome 수명 관리. 자기 프로세스 그룹으로 띄우고, 끝·실패·SIGINT·SIGTERM·SIGHUP에서 그룹 전체를 끈 것을 확인한 뒤 임시 프로필을 지운다. 여정 도중 Chrome이 끝나면 여정이 실패한다.
- `scripts/entry-browsers.mjs` — 입장 화면 처음 방문·재방문 여정과 두 화면 크기 캡처. 사용법은 [features/entry-reentry.md](features/entry-reentry.md). 증거 디렉터리를 스스로 만들고, 모든 줄이 `ok`면 종료 코드 0.
- 저장소 스크립트는 그대로 쓴다: `scripts/clock-server.mjs`, `scripts/smoke.sh`, `scripts/*-flow.mjs`, `scripts/gift-browsers.mjs`, `scripts/decoration-browsers.mjs`. 화면 여정의 판정 기준은 `features/`의 해당 파일이, API·운영 점검의 판정 기준은 `AGENTS.md`의 "화면 검증" 절이 원본이다. 각 스크립트 머리 주석도 함께 본다.

## 유지

기능이 바뀌면 `features/`의 해당 파일을 같은 PR에서 고친다. 새 사용자 기능은 파일을 하나 더하고 README 색인에 올린다. 지도를 점검할 때는 Codex의 `$mstack:moonpa-mode` 또는 Claude Code의 `/mstack:moonpa-mode`를 직접 호출하고 `maintain-verification-skill` 워크플로를 요청한다.
