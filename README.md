# 타닥타닥 (tadaktadak)

입장 코드를 아는 몇 사람만 들어와 함께 꾸미고 카드를 남기는 픽셀 아트 겨울 방 웹앱. 기획 단계다.

- 제품 개요와 범위: [docs/00-brief.md](docs/00-brief.md)
- 작업 규칙: [AGENTS.md](AGENTS.md)

## 시작

```sh
mise run setup    # 도구, 커밋 훅, 의존성(잠금 파일 그대로) 설치
mise run doctor   # 개발 환경 점검
mise run dev      # http://localhost:5173 에서 화면 + Worker API + 로컬 D1
```

## 개발 명령

| 명령 | 하는 일 |
|---|---|
| `mise run dev` | 로컬 D1에 마이그레이션을 적용하고 Vite 개발 서버를 띄운다. Worker(`worker/`)는 로컬 workerd에서 돌고 `DB` 바인딩은 `.wrangler/state`의 로컬 D1(SQLite)에 붙는다 |
| `pnpm db:migrate` | `migrations/`를 로컬 D1에 적용 |
| `mise run typecheck` | `worker-configuration.d.ts`가 `wrangler.jsonc`와 맞는지 확인하고 화면·Worker·설정 파일을 타입 검사 |
| `mise run build` | `dist/client`(정적 자산)와 `dist/worker`(Worker) 빌드 |
| `mise run test` | 단위 테스트(`node --test test/*.test.ts`): 세션 만료 경계, 방 경로 판정, 개인 코드 형식 |
| `mise run smoke` | 빌드 결과를 `vite preview`로 띄워 앱 셸, `/api/health`(Worker와 D1), API 404, 방·개인 코드 재입장 여정(`scripts/room-flow.mjs`)과 카드 전송·마감·열람 여정(`scripts/card-flow.mjs`), 선물 남기기·공개 경계(`scripts/gift-flow.mjs`)를 확인. `mise run smoke dev`는 개발 서버로 확인. 실행마다 임시 D1을 만들어 쓰고 지우므로 개발 DB(`.wrangler/state`)는 바뀌지 않는다 |
| `mise run check` | PR CI와 같은 순서로 타입 검사, 단위 테스트, 빌드, smoke |

`wrangler.jsonc`의 바인딩이나 호환 날짜를 바꾸면 `pnpm cf-typegen`으로 Worker 타입을 다시 만든다.

## 첫 배포 계획

GitHub Actions에서 `main`의 검사를 통과한 커밋을 Wrangler로 배포한다. 첫 배포는 Cloudflare Workers Free와 D1을 사용하고 `workers.dev` 주소에서 확인한다. 실기기 검증을 마친 뒤 `main` 병합 후 자동 배포를 켜고, 커스텀 도메인은 첫 배포 확인 뒤 결정한다.

1. Worker와 원격 D1을 준비하고, D1의 `DB` 바인딩과 배포 워크플로를 PR로 추가한다.
2. 첫 워크플로는 `main`에서 수동으로 실행한다. 검사한 커밋의 D1 마이그레이션을 적용하고 Worker를 배포한 뒤 HTTPS와 `/api/health`를 확인한다. 배포한 커밋과 결과는 Actions 실행 기록에 남긴다.
3. 실제 휴대폰에서 방 입장, 개인 코드 재입장, 카드와 선물의 현재 공개 상태를 확인한 뒤 자동 배포로 전환한다. 자정 전후의 동작은 검증용 서버에서 시각을 고정해 재현한다.

배포 토큰 원본은 개인 1Password의 `tadaktadak` vault에 보관하고, Actions 배포 환경에는 secret으로 등록한다. 첫 리소스 생성에 필요한 권한은 그 작업에만 사용한다. 이후 배포 토큰은 `tadaktadak` Worker의 배포 권한으로 제한하고, D1 마이그레이션에는 필요한 단계에서 `D1 Write` 권한을 별도로 사용한다.

현재 원격 D1, Worker, 배포 워크플로는 준비 단계다. [모바일 출시 후보 검증](https://github.com/y2gcoder/tadaktadak/issues/13#issuecomment-7270375033) · [Cloudflare GitHub Actions 안내](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) · [Workers 배포 권한](https://developers.cloudflare.com/workers/authorization/workers/)

## 구성

- `src/` 화면(React), `worker/` API(Cloudflare Worker), `shared/` 둘이 함께 쓰는 타입, `migrations/` D1 스키마
- 화면 스타일은 Vite의 Tailwind CSS 유틸리티와 기능별 CSS를 함께 쓴다. `src/index.css`는 Tailwind 테마와 유틸리티를 불러오고 기존 폼 및 대화창 기본 스타일을 유지한다(Preflight 비활성화).
- 화면 경로: `/` 입장(방 만들기, 입장 코드로 들어가기, 개인 코드로 다시 들어가기, 이어서 들어가기), `/rooms/:roomId` 방(방 입장 코드, 내 개인 코드)
- API: `POST /api/rooms`, `POST /api/rooms/join`, `POST /api/rooms/reenter`, `GET /api/rooms/:roomId`, `GET /api/rooms/:roomId/personal-code`, `GET /api/me/rooms`. 신원은 HttpOnly 세션 쿠키(`tadak_session`)로 서버가 정하고, 방 데이터와 개인 코드는 그 세션이 방 참여자일 때만 준다
- 두 가지 코드: **방 입장 코드**(숫자 8자리, 방 전체가 공유, 새 참여자 입장에만 씀)와 **개인 재입장 코드**(영문·숫자 12자리 `XXXX-XXXX-XXXX`, 참여자 한 명만 앎). 다른 브라우저에서는 개인 코드 하나만 넣으면 서버가 참여자와 방을 찾아 잇는다(방 입장 코드가 바뀌어도 된다). 그 브라우저가 그 방에 이미 다른 참여자로 들어와 있으면 연결을 바꾸지 않고 409로 알린다. 개인 코드는 DB에 원문 없이 전역 고유 해시(찾기용)와 세션 쿠키로만 풀리는 암호문(원래 브라우저에서 다시 보기용)으로 둔다(`migrations/0002_personal_codes.sql`). 별도 비밀값은 필요 없다
- 방장 관리 API: `POST /api/rooms/:roomId/invite-code`는 현재 코드(`{code}`)를 받아 입장 코드를 교체하고, `DELETE /api/rooms/:roomId/participants/:participantId`는 참여자의 이 방 연결과 개인 코드를 무효화한다. 내보낸 참여자의 양말·장식·카드는 방에서 숨긴다.
- 카드 전송 API: `POST /api/rooms/:roomId/cards`. 한국 시간 2026년 12월 25일 0시부터 새 전송을 거절한다.
- 받은 카드 API: `GET /api/rooms/:roomId/cards`(목록, 본문 없음), `GET /api/rooms/:roomId/cards/:cardId`(한 장의 본문). 같은 시각(D1의 현재 시각) 전에는 잠김 상태만 주고, 그 뒤에는 세션의 참여자가 받는 사람인 카드만 준다. 발신자와 다른 참여자에게는 본문을 주지 않는다. 마감·공개 경계만 검증하려면 `mise exec -- node scripts/card-flow.mjs`를 실행한다
- 공개 전후 화면을 브라우저로 확인하려면 `mise run build && mise exec -- node scripts/clock-server.mjs [port] [clock-file]`로 빌드한 Worker를 임시 SQLite와 정해 둔 서버 시각에 띄운다(검증 전용, 127.0.0.1만, 배포물에 들어가지 않음)
- 선물 API: `GET|POST /api/rooms/:roomId/gifts`. 남기기(`{giftId, body}`)는 화면이 만든 ID로 보내 다시 보내도 한 번만 저장되고 작성 마감이 없다. 목록은 카드와 같은 공개 시각(D1의 현재 시각) 전에는 상자 ID만, 그 뒤에는 그 방의 참여자 모두에게 남긴 순서대로 보낸 사람 이름과 글을 준다. 내보낸 참여자의 선물은 빠진다. 열린 거실은 3초마다 다시 읽는다(ETag가 같으면 304)
- 트리 장식 API: `GET|POST /api/rooms/:roomId/decorations`, `PATCH|DELETE /api/rooms/:roomId/decorations/:id`. 장식 하나가 D1 한 행이라 함께 저장해도 서로 덮어쓰지 않고, 옮기기·떼기는 세션의 참여자가 단 장식에만 된다. 달기는 화면이 만든 장식 ID로 보내 응답을 잃고 다시 보내도 한 번만 저장되고(열린 화면은 결과가 확정될 때까지 같은 자리 재시도에 그 ID를 다시 쓴다), 옮기기는 화면이 본 서버 `version`이 같을 때만 반영해 늦게 도착한 옛 요청이나 다른 기기가 먼저 옮긴 경우 409로 거절한다. 열린 거실은 3초마다 다시 읽는다(ETag가 같으면 304)
- `wrangler.jsonc` Worker 설정. `/api/*`는 Worker가, 나머지는 정적 자산과 SPA 대체(`index.html`)가 처리한다
- 버전: 도구는 `mise.toml`, 의존성은 `pnpm-lock.yaml`. `pnpm-workspace.yaml`이 7일 숙성(`minimumReleaseAge`)과 설치 스크립트 허용 목록을 정한다

## 라이선스

[AGPL-3.0](LICENSE)
