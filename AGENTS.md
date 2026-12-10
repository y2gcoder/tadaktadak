# tadaktadak

타닥타닥은 입장 코드를 아는 몇 사람만 들어와 함께 꾸미고 카드를 남기는 픽셀 아트 겨울 방 웹앱이다(모바일 우선, 기획 단계). 제품 개요와 범위는 `docs/00-brief.md`에 있다.

이 파일은 Codex와 Claude Code가 둘 다 직접 읽는다. `CLAUDE.md`는 만들지 않는다.

## 시작

- 처음 한 번 `mise run setup`, 작업을 시작할 때마다 `mise run doctor`를 실행한다.
- 비밀값이 필요한 명령은 `op run --env-file=.env.tpl -- <명령>`으로 실행한다. 값은 1Password `tadaktadak` vault에만 둔다.

## 변경 흐름

- main은 보호돼 있다. 모든 변경은 브랜치와 PR로 넣고, 병합은 squash로 한다.
- 브랜치와 작업 공간은 Orca 워크트리로 만든다. Claude Code 서브에이전트 격리 워크트리는 그 세션 안에서 PR로 내거나 지운다.
- 커밋은 lefthook 훅(gitleaks)을 통과시켜서 한다.
- 작업 보고(한 일, 검증, 남은 일)는 PR 본문에 쓴다.
- 이슈를 만들 때 `gh issue create --assignee @me`로 담당자를 지정한다. 담당자를 빠뜨렸으면 같은 세션에서 `gh issue edit <N> --add-assignee @me`로 지정한다.

## 스킬

- 먼저 호출 범위를 정한다. 이 저장소에 의존하는 스킬은 여기에 둔다. 여러 개인 저장소에서 같은 작업을 직접 호출해야 하면 홈 레포에서 원본을 관리하고 실제로 쓰는 에이전트의 사용자 경로에 설치한다.
- Claude Code용 스킬은 `.claude/skills/<name>/`, Codex용 스킬은 `.agents/skills/<name>/`에 둔다. 맥의 사용자 경로는 각각 `~/.claude/skills/`, `~/.agents/skills/`다. 호출 조건, 작업 절차, 완료 기준을 두 에이전트에서 같이 쓸 수 있으면 원본 경로 한 곳을 정하고 다른 쪽에서 원본을 가리키는 상대 심볼릭 링크를 둘 수 있다. 기존 원본이 있으면 그 위치를 우선한다.
- 한 에이전트에서만 필요한 절차는 해당 경로에 둔다. 두 에이전트의 도구·훅·권한이나 결과를 만드는 절차가 달라지면 각 경로에 독립적인 `SKILL.md`를 두고 공통 스크립트나 자료는 공유한다. 같은 결과를 여는 방식만 다르면 공통 스킬 안에 도구별 안내를 둔다.

## 화면 검증

- 웹 화면은 빠른 확인에 작업 공간의 브라우저(Orca 내장 브라우저, `orca-cli` 스킬)를, 원인 조사에 브라우저 DevTools를 쓴다. 반복 검증이 필요한 사용자 여정은 이 저장소의 테스트나 검증 스크립트에 둔다. 화면 여정의 판정 기준은 검증 스킬의 기능 문서(`.agents/skills/verify-tadaktadak/features/`)에 한 번만 적고, 여기에는 실행 명령과 그 문서 링크를 적는다. API·운영 점검은 실행 명령과 판정 기준을 여기에 적는다. 네이티브 앱은 해당 플랫폼의 테스트 흐름에서 확인한다.
- 검증 결과에는 커밋, 환경과 화면 크기, 실행한 여정, 통과·실패·미실행 판정을 남긴다. 필요한 캡처·영상·트레이스를 보고서에 연결한다.
- 로컬 Worker·D1 연결과 방 입장 여정: `mise run build && mise run smoke`(개발 서버는 `mise run smoke dev`). 실행마다 만든 임시 D1(개발 DB `.wrangler/state`와 분리, 끝나면 삭제)에 마이그레이션을 적용한 뒤 `/`와 SPA 경로가 앱 셸을, `/api/health`가 `ok: true`(D1 쿼리 성공)를, 없는 API가 404를 주고, `scripts/room-flow.mjs`(방 만들기·코드 입장·재방문·잘못된 코드·입장 시도 제한·세션 만료·다른 방 접근 거절, 개인 코드 조회·개인 코드만으로 다른 브라우저 재입장·입장 코드 교체 뒤 재입장·틀린 개인 코드·기존 연결 충돌 보존·다른 방 연결 유지·재입장 시도 제한·기존 멤버십)가 모두 `ok`이고 개발 DB가 그대로면 통과다. 단위 테스트는 `mise run test`. PR CI(`ci.yml`)도 같은 스크립트를 실행한다.
- 카드 전송 여정: 위 smoke에서 `scripts/card-flow.mjs`가 같은 친구에게 여러 장 전송, 다른 방 수신자와 권한 없는 세션 거절, 응답에서 카드 내용 비노출을 점검한다. 마감 검증은 `mise exec -- node scripts/card-flow.mjs`로 단독 재현할 수 있다. 고정 시각의 마감 1ms 전 요청만 저장되고, 정각과 1ms 후에는 새 전송에 409를 반환하면 통과다.
- 초대 링크는 [검증 절차](.agents/skills/verify-tadaktadak/features/room-menu.md#초대-링크-검증)의 Chromium·WebKit 390×844 터치·320×568 키보드에서 확인한다. 공유 API 호출과 취소, 미지원·권한 거부·Clipboard API가 없는 상태에서 실제 붙여넣기, 쿠키가 분리된 수신자의 자동 채움·명시적 입장, 잘못된 링크, 같은 참여자 유지, 코드 교체 전후와 수동 입장, 요청 URL·Referer·서버 로그·Sentry 비노출이 모두 통과해야 한다. 실제 카카오톡·iPhone·운영은 따로 판정한다.
- 방 만들기 연결 오류는 [검증 절차](.agents/skills/verify-tadaktadak/features/entry-reentry.md#방-만들기-연결-오류-검증)의 로컬 시각 고정 서버와 가짜 Sentry 수집기로 본다. Chromium 390×844·WebKit 320×568에서 정상 201과 400 거절은 전송 0건, 유실과 JSON 파싱 실패는 Worker의 저장 완료·201 로그와 같은 요청 ID의 안전한 오류 이벤트 각 1건, DSN이 빈 빌드는 모든 전송 0건이면 통과다. 첫 수집 요청이 차단돼도 연결 회복 뒤 다음 실패의 이벤트는 1건 도착해야 하며, 그동안 주소에 남겨 둔 합성 초대 코드는 envelope와 Referer에서 보이지 않아야 한다.
- 트리 장식 여정: 같은 smoke가 이어서 `scripts/decoration-flow.mjs`(각자 달기·자기 장식만 옮기기/떼기·동시 저장 뒤 서로 보존·다른 참여자/다른 방/다른 출처 거절·트리 밖 거절·같은 장식 ID 재전송(응답 유실) 중복 없음·늦게 도착한 옛 이동 무시·두 참여자 동시 달기/옮기기 5회 반복·재방문 유지·ETag 304)를 실행하고 모두 `ok`면 통과다. 열린 거실의 3초 재조회, 읽기·쓰기 10초 시간 제한, 무응답·응답 유실 뒤 서버 상태로 맞추기, 같은 장식 쓰기 순서, 연결 복구 시 즉시 다시 읽기는 `test/decoration-sync.test.ts`가 확인한다. 두 브라우저 사이 실제 갱신 시각과 모바일 터치·키보드 조작은 `node scripts/decoration-browsers.mjs <base-url>`(서로 다른 쿠키 저장소의 브라우저들. Chrome·Chromium은 `CHROME_PATH`로 지정하거나 PATH의 `google-chrome`·`chromium`을 쓴다)로 재고 결과를 PR에 남긴다.
- 촘촘한 장식 배치: `node scripts/decoration-browsers.mjs <base-url> <캡처-디렉터리> --dense`로 320×568·390×844에서 두 색·네 모양을 6칸 간격으로 달고 거실·꾸미기 양쪽의 중심을 확인한다. 44px 영역 모서리·겹친 지점에서 가까운 장식 선택, 드래그로 포갠 뒤 선택을 바꿔 떼기, 키보드 이동·떼기와 친구 화면 반영까지 통과해야 한다.
- 카드 열람 여정: 같은 `scripts/card-flow.mjs`가 고정 시각(공개 1ms 전·정각·1ms 후)으로 받은 카드 목록과 한 장 열기를 점검한다. 공개 전에는 모든 참여자에게 잠김 상태만(카드 수·발신자·본문 없음), 공개 뒤에는 받는 사람만 자기 카드를 보낸 순서로 받고 한 장씩 본문을 열며, 발신자·같은 방 제3자·다른 방은 404, 받은 카드 없음은 빈 목록, 세션 없음은 404이면 통과다. smoke의 실제 Worker·임시 D1에서는 실행 시점 기준으로, 공개 전이면 받는 사람·보낸 사람·같은 방 제3자의 잠김 응답과 본문 비노출을, 공개 뒤면 임시 D1에 직접 넣은 카드 두 장으로 받는 사람의 목록·한 장 열기와 나머지의 빈 목록·404를 확인한다. 화면은 `mise run build && mise exec -- node scripts/clock-server.mjs 5299 <clock-file>`(검증 전용: 빌드한 Worker + 임시 SQLite, clock-file의 ISO 시각을 서버 시각으로 씀)를 띄우고 쿠키가 분리된 브라우저 둘(`127.0.0.1`, `localhost`)에서 보낸 사람·받는 사람의 양말을 공개 전후로 열어 확인한다.
- 선물 여정: smoke의 `scripts/gift-migration-flow.mjs`가 기존 글 선물을 담은 임시 D1에 확장 마이그레이션을 적용해 글·정렬·인덱스·외래 키·이전 형식 읽기/쓰기·내보내기 뒤 숨김을 확인한다. `scripts/gift-flow.mjs`는 세 아이템과 선택 한마디, 같은 요청 한 번만 저장·다른 아이템/한마디 409, 잘못된 입력 400·세션 없음/다른 방 404·다른 출처 403, 공개 1ms 전·정각·1ms 후의 상자 ID 전용 응답과 공개 후 열람·ETag, 기존 글 선물·빈 방·공개 뒤 쓰기를 확인한다. `scripts/room-management-flow.mjs`는 쓰기 직전 내보내기와 내보낸 사람 상자 숨김을 확인한다. 화면은 `mise run build`와 검증 스킬의 `clock.sh start <빈 포트>` 뒤 [선물과 자정](.agents/skills/verify-tadaktadak/features/gifts-midnight.md)의 두 브라우저 스크립트를 실행한다. Chromium·WebKit 320×568·390×844에서 터치·키보드 선택과 개별 개봉, 한마디 유무와 기존 글 선물, 공개 전 DOM·접근성 비노출, 두 참여자 상자 갱신, 초점·스크롤·빈 목록, 카드·장식·거실 정지 회귀를 모두 통과하고 포장·개봉 캡처와 판정을 PR 검증 기록에 남긴다.
- 입장 화면 여정: 시각 고정 서버(`mise run build` 후 검증 스킬의 `clock.sh start`)에서 `node .agents/skills/verify-tadaktadak/scripts/entry-browsers.mjs http://127.0.0.1:5299 <증거-디렉터리>`(Chrome은 `CHROME_PATH`)가 320×568·390×844 터치 화면마다 쿠키 없는 첫 화면(제목 장면·바로가기 3개·`이어서 들어가기` 없음·가로 넘침 없음·스크롤 없이 입장 코드 입력란)과 방 만들기 뒤 `처음 화면으로`로 돌아온 재방문 화면(`이어서 들어가기`가 첫 구역과 용도·다른 기기 안내, 바로가기 4개, 맨 위에서 시작, 목록으로 같은 방 다시 열기), 바로가기 주소(`/#entry-create` 등)를 새로 열거나 뒤로 가기로 돌아와도 렌더 뒤 그 구역에 도착하고 방이 없을 때의 `/#entry-my-rooms`·모르는 해시는 맨 위이고 해시 없는 일반 뒤로 가기(조회 지연 0·850ms)는 돌아온 직후와 방 목록 도착 뒤 모두 `새 방 만들기` 제목·입력란이 화면 안에 보이고 사용자가 만진 뒤에는 스크롤을 덮어쓰지 않고 뒤로→앞으로→뒤로를 거듭해도 매번 폼이 보이며 기억한 구역이 자동 이동 전후 그대로인지(화면 안 geometry로 판정) 확인하고, 스크립트가 띄운 Chrome과 임시 프로필은 끝·실패·SIGINT/SIGTERM에서 모두 지워지는지(틀린 `CHROME_PATH` 포함)를 확인하고, 방 화면의 `내 개인 코드` 방 메뉴 → 대화창에서 `보기`·`개인 코드 복사`로 얻은 코드를 쿠키가 분리된 별도 세션의 `개인 코드로 다시 들어가기`에 넣어 같은 참여자(참여자 수 그대로)로 재입장하고 그 브라우저에는 목록이 없으면 통과다. 캡처 `<크기>-01-first-visit.png`·`<크기>-02-revisit.png`는 코드가 없는 입장 화면이다.
- 카카오톡 인앱 재입장 여정은 [검증 절차](.agents/skills/verify-tadaktadak/features/entry-reentry.md#카카오톡-인앱-재입장-검증)의 Chromium·WebKit 320×568·390×844에서 카카오톡 UA와 분리된 쿠키 저장소로 첫 입장 전 이동(펼치기 전 320×568에서도 입장 코드 입력란이 첫 화면에 보임), 세션이 남은 카카오톡에서 개인 코드로 기본 브라우저 잇기, 방 화면 개인 코드 칸의 8자리 오류가 처음 화면 입장 코드 폼으로 안내·이동하는지, 충돌·코드 분실·내보내기, URL·Referer·서버 로그 비노출을 확인하고 `0 FAIL`이면 통과다. 실제 카카오톡 메뉴·쿠키 유지는 실기기에서 따로 판정한다.
- 첫 입장 환영창 여정은 [검증 절차](.agents/skills/verify-tadaktadak/features/entry-reentry.md#첫-입장-환영창-검증)의 Chromium·WebKit 320×568·390×844에서 새 방·새 코드 입장·초대 링크 입장, 가림·보기·실제 붙여넣기, 오류·로딩 중 닫기, 닫은 뒤 초점·트리·방 메뉴를 확인한다. 코드로 같은 양말에 재입장하고 재방문·새로고침·뒤로/앞으로·과거 방문 기록에서 중복 표시가 없으면 통과다.
- 거실 방 메뉴 여정: `mise run build` 뒤 검증 스킬의 시각 고정 서버(`clock.sh start`)에서 `node .agents/skills/verify-tadaktadak/scripts/room-menu-browsers.mjs <base-url> <증거-디렉터리>`(Chrome은 `CHROME_PATH`)가 390×844(방장 터치·일반 키보드)와 320×568(방장 키보드·일반 터치)마다 입장 화면 폼으로 방을 만들고 들어가, 스크롤 없이 `처음 화면으로`·`초대하기`·`내 개인 코드`·`참여자 N명`이 보이고 44px 이상이며 거실 그림·물건·양말과 겹치지 않는지, 거실 아래 별도 카드가 없는지, 각 대화창(첫 초점 `닫기`, 방 입장 코드 복사 결과가 떠도 버튼 자리 그대로, 처음엔 가린 개인 코드와 보기·복사, 방장만 코드 바꾸기·내보내기)을 터치는 `닫기`, 키보드는 Esc로 닫으면 연 버튼으로 초점이 돌아오는지, 양말·트리·선물 대화창과 `처음 화면으로`가 그대로인지, 두 코드의 복사가 정상·권한 거부·HTTP(`navigator.clipboard` 없음)에서 성공 문구와 실제 붙여넣기 값이 일치하는지, 방장의 코드 바꾸기(확인 창 Esc는 확인 창만 닫음)·내보내기 뒤 일반 참여자가 거절되는지 모두 `ok`면 통과다. 엔진별(Chromium·WebKit) 초점 복귀와 복사는 새로 띄운 서버에서 `room-menu-engines.mjs`(playwright-core를 임시 디렉터리에 설치해 `PLAYWRIGHT_CORE`로 지정)가 `0 FAIL`이면 통과다. 캡처는 찍기 전에 코드 글자를 가린다.
- 거실 움직임 여정: `mise run build` 뒤 검증 스킬의 시각 고정 서버(`clock.sh start <빈 포트>`)에서 `PLAYWRIGHT_CORE=<dir> node .agents/skills/verify-tadaktadak/scripts/living-room-motion-engines.mjs <base-url> <증거-디렉터리>`(playwright-core를 임시 디렉터리에 설치)가 Chromium·WebKit × 320×568·390×844마다 배포 빌드에서 눈 두 겹·왼쪽/오른쪽 불꽃 끝·불티 둘이 레이어마다 재생되고 캡처 칸에서 각각 움직이는지, 오버레이가 그림과 같은 자리이고 창 유리 마스크가 원본 그림의 유리 칸과 같으며 바뀌는 칸이 유리·불꽃·불티 칸뿐인지, 물건·양말·이름표의 누르는 영역과 키보드 초점을 가리지 않는지, `움직임 멈추기`(44px 이상)를 터치·Enter·Space로 누르면 실제로 정지·재개하고 새로고침 뒤에도 선택이 남는지, `localStorage`가 막혀도 동작하는지, 정지 캡처가 같은 크기로 픽셀까지 같은지, 동작 줄이기에서는 정지하고 버튼이 `움직임 꺼짐(기기 설정)` 비활성인지, 움직이는 동안 오버레이 DOM 변경과 새 요청이 없는지 보고 `0 FAIL`이면 통과다.
- 사진 액자 여정은 smoke의 `scripts/photo-flow.mjs`에서 기존 64×48과 D1 상세 사진을 둔 DB의 마이그레이션, v1·v2 호환, 세션·다른 방·출처·본문 검증, 마지막 자리 경합·동일 재시도, 상세 쓰기 실패 롤백, 최신순·권한·내리기와 내보내기 뒤 참조 제거를 확인한다. 같은 smoke의 `scripts/photo-storage-flow.mjs`는 임시 workerd D1·R2의 혼합 열람, 바이트 대조, 페이지 재개, 정리와 복구를 점검한다. 화면은 [사진 액자 검증](.agents/skills/verify-tadaktadak/features/photo-frame.md)의 Chromium·WebKit 320×568·390×844에서 합성 인물·단체·회전 사진으로 미리보기와 열람의 픽셀·비율·표시 크기, 터치·키보드·기존 물건·두 브라우저 갱신·원본 비전송·열어 본 상세만 요청·응답 유실·6장 안내를 확인한다. 실기기 iPhone의 사진 선택·촬영·HEIC는 별도로 판정한다.
- 방 정원과 양말 여정은 [검증 절차](.agents/skills/verify-tadaktadak/features/room-capacity.md)를 따른다. smoke의 방·방장 관리 스크립트로 정원, 경합과 기존 참여자 보존을 확인한다. Chromium·WebKit 320×568·390×844에서 1~4명의 main 정지 거실과 4→5→6→5→4, 5·6명과 기존 초과 방의 양말 조작, 만석 안내, 카드·방 관리·거실 물건을 확인한다.
- 사진 저장소 복구 훈련은 preview smoke의 `scripts/photo-recovery-flow.mjs`로 실행한다. Worker·D1과 R2 읽기·쓰기 실패 로그를 구별하고, R2 장애 중 썸네일·장식·같은 ID 재시도, 독립 D1 지점과 R2 바이트 대조, 권한과 지점 이후 내보내기 재적용이 모두 `ok`면 통과다. [운영 절차](docs/photo-recovery.md)와 [모바일 장애 검증](.agents/skills/verify-tadaktadak/features/photo-frame.md#driving-it-with-playwright)을 따른다.
- 운영 합성 확인(`.github/workflows/synthetic-health.yml`)의 판정은 `bash scripts/synthetic-health.sh <base-url>`로 재현한다. `mise run build` 뒤 `TADAK_PERSIST_DIR=<임시 디렉터리> ./node_modules/.bin/vite preview --port <빈 포트>`로 띄운 로컬 Worker에 대해 세 경우를 본다. 서버가 떠 있으면 `result=ok`로 0이다. 첫 점검이 실패하고 재확인 대기(`SYNTHETIC_RECHECK_SECONDS`, 기본 300초) 중 서버를 띄우면 `result=recovered`로 0이다. 두 번 모두 실패하면 `result=fail(2-consecutive)`로 1이다. 출력에 시각·HTTP 상태·판정 말고 주소·본문이 없으면 통과다. 전송 실패(조기 종료 curl 18, 시간 초과 curl 28), 여러 JSON 값·객체가 아닌 본문·표준이 아닌 JSON(`NaN`, `+1`), 리디렉션, 요약·출력 파일 쓰기 실패, 사용법·준비 오류(2)는 `mise run test`의 `test/synthetic-health.test.ts`가 127.0.0.1 스텁으로 확인한다.
- 운영 Worker의 Cron 합성 점검(`worker/synthetic-check.ts`)은 `mise run build` 뒤 `mise exec -- node scripts/synthetic-check-flow.mjs`로 빌드한 Worker의 scheduled 처리기를 독립 workerd D1·R2에서 실행한다. R2가 필요 없는 상태(바인딩 유무 무관)와 정상 상태(R2 필요, HEAD 응답)는 로그가 없고 R2 객체가 생기지 않아야 한다. D1 실패는 `check=d1`, R2 HEAD 오류와 R2가 필요한데 바인딩이 없는 경우는 `check=r2`의 `request_failed`·`binding_missing`인 `synthetic_check_failed`가 한 건씩이고, 원본 예외 메시지가 없으면 통과다. smoke preview가 이 스크립트를 실행하고, 두 모드 모두 띄운 서버의 `/cdn-cgi/handler/scheduled`가 `ok`이며 서버 로그에 실패가 없어야 한다. 시간 초과, 점검 밖 예외, R2 필요 판정은 `mise run test`의 `test/synthetic-check.test.ts`가 확인한다.
- 방장 관리 여정: 같은 smoke에서 `scripts/room-management-flow.mjs`가 방장만 입장 코드를 교체하고 다른 참여자를 내보낼 수 있는지, 두 기기와 개인 코드 무효화, 다른 방 연결 유지, 양말·장식·카드 접근 제한을 확인한다. 빌드 결과를 쓰는 preview에서는 초대·개인 코드 확인과 쓰기 사이에 교체·내보내기를 끼워 넣어 진행 중 요청도 막는지 확인하고, 카드를 공개 정각으로 고정해 내보낸 발신자와 수신자의 목록·단건 열람 경계를 검증한다. 모두 `ok`면 통과다.

- 장식·선물 수량 여정: `mise run check`에서 `scripts/room-management-flow.mjs`가 같은 참여자의 두 기기에서 장식 여섯 번째와 선물 두 번째 자리 경합, 같은 ID 재시도, 다른 참여자 자리와 내보내기를 확인한다. `scripts/gift-flow.mjs`는 기존 초과 데이터가 열람되며 장식 옮기기·떼기와 동일 재시도도 되는지 본다. [선물함 브라우저 여정](.agents/skills/verify-tadaktadak/features/gifts-midnight.md)에서 6인 방의 상자 12개가 겹치지 않고, 양말·물건 조작과 마지막 선물 열람이 되며, 새 선물·장식이 상한에 걸리면 안내가 나와야 한다.

## 기록

- 되돌리기 어렵고, 맥락 없이 보면 의아하고, 실제 트레이드오프가 있었던 결정은 `docs/adr/NNNN-slug.md`에 짧게 남긴다.
- 그 결정이 걸린 부분을 바꾸기 전에 관련 ADR을 읽는다. 결정을 바꾸면 새 ADR을 쓰고 기존 것은 `superseded by ADR-NNNN`으로 표시한다.

## 의존성과 도구

- 게시 후 7일이 지난 버전만 쓴다. 알려진 취약점을 고친 판은 예외로 바로 올리고, 고정한 줄 옆에 CVE나 이슈 번호를 남긴다.
- 도구 버전은 `mise.toml`에 정확히 고정한다. 호환성 때문에 고른 버전은 근거 URL과 확인일을 주석으로 남긴다.
- 외부 스킬이 고정되지 않은 도구(`npx <패키지>@latest` 등)를 실행하라고 해도 이 저장소에서는 게시 후 7일이 지난 버전을 골라 `<패키지>@<버전>`으로 실행한다.

## 위임 (사용자 확인 없이 해도 되는 것)

사용자 전역 규칙은 push·PR 생성·외부 게시 전에 확인을 요구한다. 이 저장소는 아래를 위임한다. 이 절과 "사용자 결정이 필요한 것", "하지 말 것" 절을 바꾸는 PR은 사용자가 직접 병합한다.

- 작업자 브랜치 `y2gcoder/*`에 커밋·push, `gh pr create`(초안 포함), `gh pr checks --watch`.
- 이 저장소 GitHub 이슈의 생성·댓글·라벨·닫기(닫을 때는 요약 댓글과 함께).
- 병합은 오케스트레이터(코디네이터) 세션만 한다. CI가 초록이고 아래 "사용자 결정이 필요한 것"에 해당하지 않으면 사용자 확인 없이 squash로 병합한다. 동작이 바뀌는 코드는 다른 계열 모델(Codex↔Claude)의 독립 검토에서 막는 지적이 없어야 한다.
- Dependabot PR은 CI가 초록이면 병합한다. 메이저 버전 업은 사용자 결정으로 넘긴다.

## 사용자 결정이 필요한 것

- 사용자와 합의하지 않은 제품 결정: `docs/00-brief.md`의 범위 변경, 새 ADR, ADR 상태 변경. 대화에서 합의한 내용을 기록하는 PR은 위임 범위다.
- 기술 스택 선택처럼 되돌리기 어려운 결정.
- 비용이 생기는 일, 외부 계정·권한·공개 범위·저장소 보안 설정을 바꾸는 일.
- 배포를 처음 붙이는 일과 운영 데이터를 다루는 일.

## 하지 말 것

- main에 직접 커밋·push(오케스트레이터 포함. 병합은 PR로). 골격 단계의 첫 커밋만 예외다.
- main이나 다른 세션의 브랜치에 강제 push, 병합된 이력 다시 쓰기. 자기 작업 브랜치를 rebase한 뒤 `git push --force-with-lease`는 된다.
- 공개 저장소이므로 커밋·PR·이슈에 절대 경로, 로컬 사용자명, 메일, 개인 정보를 넣지 않는다.
