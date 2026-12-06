# 타닥타닥 (tadaktadak)

입장 코드를 아는 몇 사람만 들어와 함께 꾸미고 카드를 남기는 픽셀 아트 겨울 방 웹앱. 기획 단계다.

- 제품 개요와 범위: [docs/00-brief.md](docs/00-brief.md)
- 작업 규칙: [AGENTS.md](AGENTS.md)

## 시작

```sh
mise run setup    # 도구, 커밋 훅, 의존성(잠금 파일 그대로) 설치
mise run doctor   # 개발 환경 점검
mise run dev      # http://localhost:5173 에서 화면 + Worker API + 로컬 D1·R2
```

## 개발 명령

| 명령 | 하는 일 |
|---|---|
| `mise run dev` | 로컬 D1에 마이그레이션을 적용하고 Vite 개발 서버를 띄운다. Worker(`worker/`)의 D1·R2 바인딩은 `.wrangler/state`에 로컬 상태를 둔다 |
| `pnpm db:migrate` | `migrations/`를 로컬 D1에 적용 |
| `mise run typecheck` | `worker-configuration.d.ts`가 `wrangler.jsonc`와 맞는지 확인하고 화면·Worker·설정 파일을 타입 검사 |
| `mise run build` | `dist/client`(정적 자산)와 `dist/worker`(Worker) 빌드 |
| `mise run test` | 단위 테스트(`node --test test/*.test.ts`): 세션 만료 경계, 방 경로 판정, 개인 코드 형식, 배포 대상 판정 |
| `mise run smoke` | 빌드 결과를 `vite preview`로 띄워 앱 셸, `/api/health`(Worker와 D1), API 404, 방·개인 코드 재입장 여정(`scripts/room-flow.mjs`)과 카드 전송·마감·열람 여정(`scripts/card-flow.mjs`), 픽셀 선물·공개 경계(`scripts/gift-flow.mjs`)와 기존 글 선물 마이그레이션(`scripts/gift-migration-flow.mjs`)을 확인. `mise run smoke dev`는 개발 서버로 확인. 실행마다 임시 D1·R2로 사진 업로드·이전과 복구도 확인하고 상태를 지우므로 개발 상태(`.wrangler/state`)는 바뀌지 않는다 |
| `mise run check` | PR CI와 같은 순서로 타입 검사, 단위 테스트, 빌드, smoke |

`wrangler.jsonc`의 바인딩이나 호환 날짜를 바꾸면 `pnpm cf-typegen`으로 Worker 타입을 다시 만든다.

## 첫 배포

GitHub Actions에서 `main`의 검사를 통과한 커밋을 Wrangler로 배포한다. 기존 Cloudflare Workers Paid 계정의 Worker와 D1을 사용하며, 첫 배포는 `workers.dev` 주소에서 검증했다. 실기기 검증을 마친 뒤 `main` 병합 후 자동 배포를 켠다.

공개 주소는 [tadaktadak.app](https://tadaktadak.app/)이다. Cloudflare 대시보드에서 기존 Worker에 Custom Domain으로 연결했다. 이미 공유된 `workers.dev` 주소도 같은 Worker로 연결된다. 주소별 브라우저 세션은 분리되므로 새 주소에서 기존 방을 열 때는 개인 재입장 코드를 쓴다. 도메인 설정은 운영 배포 토큰으로 변경하지 않는다.

카카오톡 링크 미리보기는 `index.html`의 Open Graph 태그와 `public/share/winter-room.png`를 사용한다. 크롤러에는 모든 방의 공통 이미지와 문구가 보인다. 커스텀 도메인으로 옮길 때는 `og:url`·`og:image`와 `scripts/deploy.ts`의 `PUBLIC_SITE_URL`을 새 공개 HTTPS 주소로 갱신한다. 카카오톡에서 이전 문구나 이미지가 보이면 [카카오톡 URL 메타정보 관리](https://developers.kakao.com/tool/debugger/sharing)에서 공유한 주소를 조회하고 캐시를 초기화한다.

1. Worker와 원격 D1을 준비하고, D1의 `DB` 바인딩과 배포 워크플로를 PR로 추가한다.
2. 첫 워크플로는 `main`에서 수동으로 실행한다. 검사한 커밋의 D1 마이그레이션을 적용하고 Worker를 배포한 뒤 HTTPS와 `/api/health`를 확인한다. 배포한 커밋과 결과는 Actions 실행 기록에 남긴다.
3. 실제 휴대폰에서 방 입장, 개인 코드 재입장, 카드와 선물의 현재 공개 상태를 확인한 뒤 자동 배포로 전환한다. 자정 전후의 동작은 검증용 서버에서 시각을 고정해 재현한다.

2026-11-30에 `main`의 `ef85025`를 처음 수동 배포했다. D1 마이그레이션과 공개 HTTPS의 앱 셸·`/api/health` 점검이 통과했다. 실기기 검증이 남아 있다. [첫 운영 배포 실행 기록](https://github.com/y2gcoder/tadaktadak/actions/runs/46377532030)

### 배포 워크플로

Actions → `deploy` → Run workflow(`main`). 사진 저장소 적용은 [운영 절차와 승인 범위](docs/photo-storage.md)를 따른다. 수동 실행(`workflow_dispatch`)이고 `main`이 아니면 첫 단계에서 멈춘다. GitHub 토큰은 읽기 전용(`contents: read`)이고, 운영 작업은 `deploy-production` 그룹으로 한 번에 하나씩 돌며 진행 중인 실행은 취소하지 않는다.

| 순서 | 단계 | Cloudflare 값 |
|---|---|---|
| 1 | PR CI와 같은 설치(잠금 파일 그대로)·타입 검사·단위 테스트·빌드·`smoke.sh preview` | 없음 |
| 2 | `node scripts/deploy.ts config`: 빌드한 `dist/worker/wrangler.json`의 Worker 이름(`tadaktadak`)·D1 바인딩(`DB` → `tadaktadak`)·R2 로컬 바인딩(`PHOTO_DETAILS`)·`workers_dev: true`·`preview_urls: false`·Cron 합성 점검 일정(`*/5 * * * *`)·routes와 KV 없음·git에 원격 ID 없음을 확인하고, 계정·D1 ID를 더하고 지정된 경우에만 R2를 바인딩한 `dist/worker/wrangler.production.json`을 만든다. 이어서 `wrangler deploy --dry-run` | 변수만 |
| 3 | `wrangler deployments list --name tadaktadak --json`(읽기 전용, 출력은 숨김)으로 Worker 토큰이 tadaktadak을 읽을 수 있는지 확인. 토큰이 비었거나 틀려 D1만 바뀐 채 멈추지 않게 D1보다 먼저 한다 | Worker 토큰만 |
| 4 | 첫 호출로 `wrangler d1 list --json`(읽기 전용, 출력은 숨김): 운영 설정의 D1 ID가 이 계정의 `tadaktadak` D1 하나와 정확히 같아야 한다(ID 없음·이름 다름·같은 이름 중복이면 중단). R2가 없는 설정이면 확장 전·후 D1을 검사해 활성화 이력과 참조가 없는 경우에만 허용한다. `wrangler d1 migrations list` → `apply` → `list`(남은 것이 없어야 통과), `--remote --config dist/worker/wrangler.production.json` | D1 토큰만 |
| 5 | 빌드 지문이 1의 빌드 그대로인지 확인한 뒤 `wrangler deploy --config dist/worker/wrangler.production.json`. 출력 파일에서 새 버전과 Wrangler의 발행 대상인 `WORKERS_DEV_URL`·Cron 일정(`schedule: */5 * * * *`)을 확인. Cron은 설정 파일의 일정으로 바뀐다 | Worker 토큰만 |
| 6 | `node scripts/deploy.ts health`: `WORKERS_DEV_URL`과 `https://tadaktadak.app`에서 HTTPS GET `/`(앱 셸)와 GET `/api/health`(`ok`, Worker·D1 ok). 리디렉션 없이 200이어야 하고 5초 간격 최대 12번 | 없음 |

마이그레이션과 배포는 같은 운영 설정 파일을 쓰므로 같은 계정·Worker·D1을 본다. 고정한 Wrangler 4.164.0은 `wrangler deploy`에서 지정한 바인딩의 리소스가 없으면 자동으로 만들고(`--experimental-provision` 기본값 true), D1 명령은 ID가 없으면 이름으로 찾는다. 그래서 2단계가 원격 호출 전에 D1 ID를 채우고 지정된 버킷 이름만 사용하며, 배포에는 `--no-x-provision --no-autoconfig`을 준다. 빌드 결과 위치(`dist/worker/wrangler.json`, `dist/client`)는 고정한 `@cloudflare/vite-plugin` 1.70.1의 빌드 출력과 `wrangler deploy --dry-run`으로 확인했다(확인일 2026-11-30).

#### 배포가 중간에 실패했을 때

Actions 요약의 Worker 버전이 `버전 미확인, 부분 반영 가능`이면 5단계(`wrangler deploy`와 출력 확인)가 실패하거나 취소된 것이다. 고정한 Wrangler 4.164.0은 새 Worker를 올린 뒤 Cron 일정을 등록하므로(소스 확인), 일정 등록이나 출력 확인에서 실패해도 새 코드는 이미 활성일 수 있다. 다시 실행하기 전에 다음을 확인한다.

1. 활성 버전: 대시보드 Workers & Pages → `tadaktadak` → Deployments에서 활성 버전과 배포 시각이 이 실행의 커밋 이후인지 본다. 버전 ID는 공개 기록에 붙이지 않는다.
2. 두 주소의 응답: `production` 환경 변수 `WORKERS_DEV_URL`의 값을 같은 이름의 셸 변수로 두고 `mise exec -- node scripts/deploy.ts health`를 실행한다(`workers.dev`와 공개 도메인의 앱 셸·`/api/health`).
3. Cron 등록: 같은 Worker의 Settings → Trigger Events(Cron Triggers)에 `*/5 * * * *` 하나만 있는지, 실패 로그의 `Cron schedules` 항목에 권한 오류가 있는지 본다. 일정 수정 API 명세는 Workers 단위 `Editor` 토큰을 허용하고, 2026-12-05 `794522c` 배포에서 운영 배포 토큰으로 일정이 등록됐다(관측). [일정 수정 API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)

원인을 고친 뒤 같은 `main` 커밋으로 워크플로를 다시 실행한다. 배포 단계 전에 멈춘 실행은 `(배포하지 않음)`으로 남는다.

GitHub `production` 환경(배포 브랜치 `main`만)에 둔다.

| 종류 | 이름 | 값 |
|---|---|---|
| 변수 | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID(소문자 16진수 32자) |
| 변수 | `CLOUDFLARE_D1_DATABASE_ID` | 운영 D1 `tadaktadak`의 ID(UUID) |
| 변수(승인 후) | `CLOUDFLARE_PHOTO_R2_BUCKET` | 승인된 비공개 사진 상세 전용 R2 버킷 이름. 활성화 이력이나 참조가 생기면 필수 |
| 변수 | `WORKERS_DEV_URL` | `https://tadaktadak.<계정 하위 도메인>.workers.dev`(경로·포트 없음) |
| 변수(선택) | `SENTRY_BROWSER_DSN` | Sentry 브라우저 프로젝트의 공개 DSN. 비어 있으면 브라우저 오류 수집이 꺼진다 |
| secret | `CLOUDFLARE_D1_MIGRATION_TOKEN` | 계정 범위 `D1 Write`. 4단계에서만 쓴다 |
| secret | `CLOUDFLARE_DEPLOY_TOKEN` | `tadaktadak` Worker 단위 `Editor`. 3·5단계에서만 쓴다 |

토큰 원본은 개인 1Password의 `tadaktadak` vault에 둔다. 첫 리소스 생성에 필요한 권한은 그 작업에만 사용한다. Worker 단위 권한은 이미 있는 Worker에만 줄 수 있고, 새 Worker를 만드는 데는 Workers 제품 범위 `Admin`이 필요하므로 Worker는 배포 전에 따로 만든다([Workers 권한](https://developers.cloudflare.com/workers/authorization/workers/)). 문서상 기존 Worker 배포는 그 Worker의 `Editor`면 되고 바인딩한 D1에 대한 권한은 따로 필요 없다. 계정 ID를 설정에 넣으므로 Wrangler가 계정을 찾으려고 `/memberships`를 부르지 않는다. 고정한 Wrangler는 배포 중 Worker의 `workers.dev` 주소를 Worker 단위 API에서 받지 못하면 계정 단위 `GET /accounts/<id>/workers/subdomain`을 부른다. 첫 운영 배포에서는 Worker 단위 API가 주소를 반환했고, 해당 Worker의 `Editor` 권한으로 배포를 완료했다.

원격 호출 없이 2단계와 4단계의 마이그레이션을 가짜 값으로 재현하려면 빌드한 뒤 다음을 실행한다(실제 값과 토큰을 쓰지 않는다).

```sh
mise run build
export GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main \
  CLOUDFLARE_ACCOUNT_ID=$(printf 'a%.0s' {1..32}) CLOUDFLARE_D1_DATABASE_ID=00000000-0000-4000-8000-000000000000 \
  WORKERS_DEV_URL=https://tadaktadak.example.workers.dev
unset CLOUDFLARE_PHOTO_R2_BUCKET
mise exec -- node scripts/deploy.ts config
./node_modules/.bin/wrangler deploy --dry-run --config dist/worker/wrangler.production.json --no-x-provision --no-autoconfig
d1=$(mktemp -d)   # 같은 운영 설정으로 임시 로컬 D1에 마이그레이션
mise exec -- node scripts/deploy.ts photo-guard dist/worker/wrangler.production.json before --local --persist-to "$d1"
./node_modules/.bin/wrangler d1 migrations apply DB --local --persist-to "$d1" --config dist/worker/wrangler.production.json
mise exec -- node scripts/deploy.ts photo-guard dist/worker/wrangler.production.json after --local --persist-to "$d1"
```

판정 규칙과 실패 경우(다른 브랜치, 빈 변수, 다른 Worker·D1, 계정의 D1 목록과 ID 불일치·중복·없음, 빌드 전 설정, 배포 중단, 응답 이상)는 `test/deploy.test.ts`가 확인한다. [모바일 출시 후보 검증](https://github.com/y2gcoder/tadaktadak/issues/13#issuecomment-7270375033) · [Cloudflare GitHub Actions 안내](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)

## 방 만들기 연결 오류 추적

- 브라우저가 방 만들기마다 난수 UUID v4를 `X-Tadak-Request-Id`에 넣는다. Workers Logs에서 같은 `requestId`의 `room_create_received`와 `room_create_completed`를 찾는다. 완료 로그는 D1 트랜잭션 완료 여부(`saved`), 응답 상태(`status`), Worker의 I/O 기준 경과 시간(`durationMs`)을 담는다. 없는 ID와 형식이 틀린 ID는 Worker가 새 UUID로 바꾼다. [Workers 타이머](https://developers.cloudflare.com/workers/runtime-apis/performance/)
- Sentry는 방 만들기 `fetch` 거절과 2xx 응답의 JSON 읽기 실패만 보낸다. `requestId` 태그로 같은 요청을 검색할 수 있고, 이벤트에는 단계(`fetch` 또는 `response_body`), 경과 시간, 고정된 오류 분류, 앱 버전(배포 커밋), JSON 읽기 실패 때의 HTTP 상태가 남는다. 자동 이벤트와 리플레이를 끄고, 오류 원문·사용자 데이터·브라우저 페이지 URL을 이벤트에 넣지 않는다. 수집 요청의 Cookie·Referer 전송과 이벤트의 IP 추론도 끈다. 브라우저의 교차 출처 요청에는 통상적인 Origin 헤더가 붙는다. [Sentry 태그](https://docs.sentry.io/platforms/javascript/enriching-events/tags/) · [Sentry 수집 항목](https://docs.sentry.io/platforms/javascript/data-management/data-collected/)
- Workers Logs에서 호출 로그·트레이스·Issues를 끄고 플랫폼 URL의 쿼리를 제거한다. 방 생성의 경로는 고정된 `/api/rooms`다. Cloudflare가 붙이는 실행 메타데이터는 운영 확인에서 점검한다. 2026-12-01 기준 Cloudflare Paid는 계정 전체에 수집 50 GB와 저장 10 GB-month를 포함하며 초과 시 각각 GB당 $0.25, GB-month당 $0.10이다. Sentry Developer 무료 플랜에는 오류 5천 건이 포함된다. 운영에 켜기 전에 계정의 공유 사용량과 프로젝트 한도를 확인한다. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) · [URL 쿼리 제거 설정](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/script_and_version_settings/methods/edit/) · [Cloudflare 요금](https://developers.cloudflare.com/observability/pricing/) · [Sentry 요금](https://sentry.io/pricing/)
- [로컬 검증과 iPhone Safari 판정](.agents/skills/verify-tadaktadak/features/entry-reentry.md#방-만들기-연결-오류-검증)은 정상 201, 저장 뒤 응답 유실, 201 본문 파싱 실패, 400 거절을 다룬다.

## 구성

- `src/` 화면(React), `worker/` API(Cloudflare Worker), `shared/` 둘이 함께 쓰는 타입, `migrations/` D1 스키마
- 화면 스타일은 Vite의 Tailwind CSS 유틸리티와 기능별 CSS를 함께 쓴다. `src/index.css`는 Tailwind 테마와 유틸리티를 불러오고 기존 폼 및 대화창 기본 스타일을 유지한다(Preflight 비활성화).
- 화면 경로: `/` 입장(방 만들기, 입장 코드로 들어가기, 개인 코드로 다시 들어가기, 이어서 들어가기), `/rooms/:roomId` 방(방 입장 코드, 내 개인 코드)
- 초대 링크는 거실의 `초대하기`에서 기기 공유 메뉴로 보내거나 `링크 복사`로 가져올 수 있다. 받은 링크를 열면 입장 코드가 채워지고, 받는 사람이 이름을 적고 `들어가기`를 누른다. 코드를 바꾸면 이전 링크로는 새로 들어올 수 없다. [초대 링크 검증 절차](.agents/skills/verify-tadaktadak/features/room-menu.md#초대-링크-검증)
- 링크의 `/#invite=<입장 코드>`에서 코드는 HTTP 요청과 Referer에 포함되지 않는 fragment로 전달한다. 입장 화면은 코드를 읽은 뒤 현재 주소를 `/#entry-join`으로 바꾼다. 새로고침 후 다시 채우려면 받은 링크를 다시 연다. 공개 미리보기는 기존 입장 화면과 같다. [Fetch 표준](https://fetch.spec.whatwg.org/#http-network-or-cache-fetch)
- API: `POST /api/rooms`, `POST /api/rooms/join`, `POST /api/rooms/reenter`, `GET /api/rooms/:roomId`, `GET /api/rooms/:roomId/personal-code`, `GET /api/me/rooms`. 신원은 HttpOnly 세션 쿠키(`tadak_session`)로 서버가 정하고, 방 데이터와 개인 코드는 그 세션이 방 참여자일 때만 준다
- 두 가지 코드: **방 입장 코드**(숫자 8자리, 방 전체가 공유, 새 참여자 입장에만 씀)와 **개인 재입장 코드**(영문·숫자 12자리 `XXXX-XXXX-XXXX`, 참여자 한 명만 앎). 다른 브라우저에서는 개인 코드 하나만 넣으면 서버가 참여자와 방을 찾아 잇는다(방 입장 코드가 바뀌어도 된다). 그 브라우저가 그 방에 이미 다른 참여자로 들어와 있으면 연결을 바꾸지 않고 409로 알린다. 개인 코드는 DB에 원문 없이 전역 고유 해시(찾기용)와 세션 쿠키로만 풀리는 암호문(원래 브라우저에서 다시 보기용)으로 둔다(`migrations/0002_personal_codes.sql`). 별도 비밀값은 필요 없다
- 방장 관리 API: `POST /api/rooms/:roomId/invite-code`는 현재 코드(`{code}`)를 받아 입장 코드를 교체하고, `DELETE /api/rooms/:roomId/participants/:participantId`는 참여자의 이 방 연결과 개인 코드를 무효화한다. 내보낸 참여자의 양말·장식·카드는 방에서 숨긴다.
- 카드 전송 API: `POST /api/rooms/:roomId/cards`. 한국 시간 2026년 12월 25일 0시부터 새 전송을 거절한다.
- 받은 카드 API: `GET /api/rooms/:roomId/cards`(목록, 본문 없음), `GET /api/rooms/:roomId/cards/:cardId`(한 장의 본문). 같은 시각(D1의 현재 시각) 전에는 잠김 상태만 주고, 그 뒤에는 세션의 참여자가 받는 사람인 카드만 준다. 발신자와 다른 참여자에게는 본문을 주지 않는다. 마감·공개 경계만 검증하려면 `mise exec -- node scripts/card-flow.mjs`를 실행한다
- 공개 전후 화면을 브라우저로 확인하려면 `mise run build && mise exec -- node scripts/clock-server.mjs [port] [clock-file]`로 빌드한 Worker를 임시 SQLite와 정해 둔 서버 시각에 띄운다(검증 전용, 127.0.0.1만, 배포물에 들어가지 않음)
- 선물 API: `POST /api/rooms/:roomId/gifts/items`는 `{giftId, item, body?}`를 받는다. `item`은 `cocoa`(코코아), `cookie`(쿠키), `star`(별) 중 하나이고 한마디는 200자까지다. 같은 ID로 같은 아이템과 한마디를 다시 보내면 한 번만 저장되고, 내용이 바뀌면 409다. 기존 열린 화면은 `POST /api/rooms/:roomId/gifts`로 글 전용 선물을 계속 남긴다. 선물에는 작성 마감이 없다.
- 선물 목록: `GET /api/rooms/:roomId/gifts`는 카드와 같은 공개 시각(D1 시각) 전에는 상자 ID만 준다. 정각부터는 방의 모두에게 남긴 순서대로 아이템·보낸 사람·한마디를 준다. 글 전용 선물에는 `item`이 없고 한마디 없는 아이템에는 `body: ""`가 온다. 내보낸 참여자의 선물은 빠지고, 열린 거실은 3초마다 읽는다(ETag가 같으면 304).
- 사진 액자는 창문과 트리 사이에 있다. 방 참여자는 사진을 골라 픽셀 미리보기를 보고 최대 6장까지 함께 걸 수 있다. 거실에는 가장 최근에 건 사진이 보이고, 액자를 열면 한 장씩 넘겨 볼 수 있다. 작성자는 자기 사진을, 방장은 어느 사진이든 내릴 수 있다. 내리거나 작성자가 방에서 내보내지면 사진은 보이지 않고 빈자리가 생긴다. [사진 액자 검증](.agents/skills/verify-tadaktadak/features/photo-frame.md)
- 브라우저는 기존 216색 팔레트로 64×48 썸네일과 긴 변 최대 256px인 상세 사진을 만든다. 상세 사진은 브라우저가 읽은 방향과 비율에 맞추며 작은 원본의 픽셀 수는 유지한다. 명시적으로 걸 때 두 변환본만 전송한다. 상세에는 너비·높이 4바이트와 팔레트 인덱스가 들어가며, 전체 업로드는 최대 68,612바이트다.
- 방 상태의 `photos`는 사진 ID와 작성자 ID만 최신순으로 담는다. `GET|PUT|DELETE /api/rooms/:roomId/photos/:photoId`는 기존 64×48 읽기·쓰기와 삭제를 지원하고, 새 클라이언트는 v2로 걸고 열어 본 한 장을 `GET …/:photoId/detail`로 요청한다. 기존 사진은 상세 경로에서도 64×48 원래 픽셀을 돌려준다. 상세는 기본 D1에 저장하며, 비공개 R2를 명시적으로 활성화한 뒤 새 상세를 R2에 저장한다. D1에서 쓰기 검사를 마친 사진만 방에 표시한다. D1의 기존 상세 BLOB도 같은 경로에서 열 수 있다. [사진 저장소 운영 절차](docs/photo-storage.md)
- 트리 장식 API: `GET|POST /api/rooms/:roomId/decorations`, `PATCH|DELETE /api/rooms/:roomId/decorations/:id`. 장식 하나가 D1 한 행이라 함께 저장해도 서로 덮어쓰지 않고, 옮기기·떼기는 세션의 참여자가 단 장식에만 된다. 달기는 화면이 만든 장식 ID로 보내 응답을 잃고 다시 보내도 한 번만 저장되고(열린 화면은 결과가 확정될 때까지 같은 자리 재시도에 그 ID를 다시 쓴다), 옮기기는 화면이 본 서버 `version`이 같을 때만 반영해 늦게 도착한 옛 요청이나 다른 기기가 먼저 옮긴 경우 409로 거절한다. 열린 거실은 3초마다 다시 읽는다(ETag가 같으면 304)
- `wrangler.jsonc` Worker 설정. `/api/*`는 Worker가, 나머지는 정적 자산과 SPA 대체(`index.html`)가 처리한다. 원격 계정·D1 ID는 두지 않는다(운영 값은 배포 워크플로가 빌드 결과에만 넣는다)
- 버전: 도구는 `mise.toml`, 의존성은 `pnpm-lock.yaml`. `pnpm-workspace.yaml`이 7일 숙성(`minimumReleaseAge`)과 설치 스크립트 허용 목록을 정한다

## 라이선스

[AGPL-3.0](LICENSE)
