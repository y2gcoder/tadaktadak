# 시즌 사진 저장소 점검과 복구

[#80](https://github.com/y2gcoder/tadaktadak/issues/80)에서 시즌 전 점검과 합성 복구 훈련을 다룬다. [#74](https://github.com/y2gcoder/tadaktadak/issues/74)는 운영의 기존 D1 상세 9장(440,868바이트)을 R2에 복사하고 SHA-256을 대조했다. 두 운영 주소와 합성 방의 기본 사진 여정도 확인했다. D1 사본은 보관 중이다. [기존 smoke](photo-storage.md)는 이전·경합·실패한 쓰기·D1 복원·고아 정리를 검증한다. 이번 훈련은 장애 신호, 부분 장애 때의 앱 동작, 별도 D1 복구 지점과 별도 R2 사본을 함께 여는 절차를 검증한다.

## 시즌 전과 주요 배포 뒤

1. 시즌 전에 `mise run doctor`와 `mise run check`를 실행한다. 앱을 빌드한 뒤 복구 훈련만 다시 실행하려면 `mise exec -- node scripts/photo-recovery-flow.mjs`를 쓴다. 모바일 화면은 [사진 액자 검증](../.agents/skills/verify-tadaktadak/features/photo-frame.md#driving-it-with-playwright)의 실제 로컬 workerd 경로를 따른다.
2. 주요 배포 뒤 Actions의 배포 버전과 마지막 health 단계를 확인한다. 두 주소를 다시 점검할 때는 GitHub `production`에 설정된 공개 `WORKERS_DEV_URL`을 셸에 넣고 `mise exec -- node scripts/deploy.ts health`를 실행한다. 이 명령은 앱 셸과 D1의 `select 1`만 확인한다. 배포 전후의 스키마·바인딩 검사는 D1 쓰기 모드와 R2 참조를 확인한다. 사진 상세 읽기와 쓰기는 다음 단계에서 확인한다. [배포 흐름](../README.md#배포-워크플로)
3. 승인된 합성 전용 확인 방에서 기존 합성 R2 상세를 열고, 새 합성 사진을 건다. 거실 썸네일, 쿠키가 분리된 다른 참여자의 상세 열람, 내리기 뒤 사라짐을 확인한다. 브라우저 개발자 도구에서 합성 PUT을 같은 ID로 다시 보내도 사진은 한 장이어야 한다. 로그의 확인 시간대에 사진 실패 신호가 없고, 방 밖 세션에서 상세는 404여야 통과다. 방 코드·사진·개인 정보는 검증 기록에서 빼고 버전·시각·판정만 남긴다.
4. 운영 승인 뒤 아래 명령으로 쓰기 모드·D1 상세 바이트·정리 대기를 기록한다. 페이지마다 `pending`을 합산해 `done: true`까지 읽는다. 같은 회차에는 한 작업자가 같은 체크포인트를 사용한다. 새 점검에는 새 파일을 쓴다. 운영 자격 증명과 작업 대상은 [사진 저장소 운영 명령](photo-storage.md#운영-명령)에서 확인한다.

```sh
op run --env-file=.env.tpl -- mise exec -- node scripts/photo-storage.mjs status --remote
op run --env-file=.env.tpl -- mise exec -- node scripts/photo-storage.mjs count-orphans --remote --checkpoint <비공개-디렉터리>/orphans.json --limit 12
```

`expired_stages`는 D1에 남은 1시간 이상 된 미참조 쓰기 후보 수다. R2에 해당 바이트가 존재하는지는 별개다. `count-orphans`의 `pending`은 해당 후보 행까지 없어진 R2 객체 수다. 진행 중 쓰기와 정리에 따라 수는 바뀔 수 있다. 두 값을 각각 기록하고, DB 전체 크기 추이는 Cloudflare의 D1 → 대상 DB → Metrics에서 확인한다. R2 → 대상 버킷 → Metrics의 객체 수·저장 바이트·작업량으로 장기 추이를 본다. [D1 지표](https://developers.cloudflare.com/d1/observability/metrics-analytics/) · [R2 지표](https://developers.cloudflare.com/r2/platform/metrics-analytics/)

## 장애 분류와 알림

Workers & Pages → `tadaktadak` → Observability에서 버전·시간대를 좁히고 구조화된 `event` 값을 검색한다. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)

| 관측 | 먼저 확인할 곳 |
| --- | --- |
| 앱 셸 또는 `/api/health`가 응답하지 않거나 Worker 형식이 아님 | 배포 기록, 두 호스트 응답, Worker 오류·Cloudflare 상태 |
| `/api/health`가 `503`, `d1.ok=false`, `d1_health_check_failed` | D1 바인딩·D1 지표 |
| 사진 요청이 `500 internal`, `photo_request_failed` | 해당 메서드의 D1·Worker 처리. `select 1`이 정상이어도 스키마와 실제 쿼리는 실패할 수 있다. |
| 상세 요청이 `503 photo_unavailable`, `photo_r2_failed`의 `operation=read` | `binding_missing`이면 배포의 `PHOTO_DETAILS` 바인딩, `object_unavailable`이면 R2 읽기·객체 유무·실제 SHA-256 |
| 업로드가 `503 photo_unavailable`, `photo_r2_failed`의 `operation=write` | `binding_missing`이면 바인딩, `request_failed`이면 R2 쓰기 및 조건부 쓰기 결과 |
| 업로드 503에 위 R2 로그가 없음 | 쓰기 모드 변경·후보 만료와 겹쳤는지 확인한 뒤 같은 ID로 재시도 |

애플리케이션이 기록하는 사진 오류 이벤트의 필드는 `event`와 `operation`·`reason` 또는 `event`와 `method`다. Cloudflare는 이 필드와 별도로 요청 메타데이터를 붙일 수 있다. 기존 설정에서 호출 로그와 트레이스는 꺼져 있고 URL 쿼리 문자열은 제거된다. 사진 요청의 URL 경로(`/api/rooms/<roomId>/photos/<photoId>`, 상세는 뒤에 `/detail`)에는 방 ID와 사진 ID가 들어가므로 해당 경로가 메타데이터에 포함될 수 있다. 운영 승인 뒤 합성 요청으로 저장된 로그와 실제 수신한 알림에 어떤 필드가 포함되는지 확인한다. 공유 기록에는 집계와 판정만 남긴다. 데이터가 적거나 사용이 없는 시간에는 합성 점검으로 읽기와 쓰기를 직접 확인한다.

시즌 중 알림 초안은 동일한 사진 실패 경로의 로그가 15분 안에 3건 발생하거나 합성 확인이 5분 간격으로 2회 연속 실패하면 담당자에게 알리는 것이다. 한 건도 바로 조회할 수 있고, 바인딩 누락·데이터 불일치가 합성 점검에서 확인되면 추가 발생을 기다리지 않고 확인한다. 요청이 적어 비율이 크게 출렁이는 점과 한 번의 재시도로 끝나는 오류를 고려했다. 배포 직후와 크리스마스 자정 전후에는 운영 당번이 합성 점검을 확인한다. 담당자 제안은 저장소 운영자(`@y2gcoder`), 부재 시 백업 담당자와 통지 수단은 시즌 전에 지정한다. 자동 알림은 승인 뒤 계정에서 Workers Logs 데이터셋과 실행 주기를 확인하고 Monitors로 설정해 합성 이벤트 수신까지 시험한다. 설정·수신 시험이 미완료인 동안은 당번이 직접 로그와 합성 경로를 점검한다. [Cloudflare Monitors 안내](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#alert-on-warning-queries-with-monitors)

합성 확인 1단계는 읽기 전용이다. GitHub Actions [`synthetic-health`](../.github/workflows/synthetic-health.yml)가 5분마다(`2-59/5 * * * *`) 공개 주소의 `GET /api/health`를 확인한다. 응답이 끝까지 전송되고 HTTP 200이며 본문이 표준 JSON(`JSON.parse`) 객체 하나이고 `ok`가 `true`면 정상이다. 첫 점검이 실패하면 같은 실행 안에서 5분 뒤 다시 확인하고, HTTP 점검이 둘 다 실패일 때 실행을 실패로 끝낸다(curl·node가 없는 등의 준비 오류도 실행 실패다). GitHub는 일정을 마지막으로 바꾼 사람에게, 꺼진 일정을 다시 켰다면 다시 켠 사람에게 실패 알림을 보내며, 받는 방식은 그 사람의 알림 설정을 따른다. 저장소 secret `ALERT_SLACK_WEBHOOK_URL`에 Slack Incoming Webhook 주소를 등록하면 2회 연속 실패 때 Slack에도 한 줄을 보낸다(선택). Slack 단계는 판정 스크립트가 남긴 실행 출력으로 2회 연속 실패를 알아보므로, 그 출력 기록이 실패하면 Slack 알림은 생략되고 GitHub 실패 알림만 남는다. 실행 로그는 공개되므로 판정 스크립트 출력과 실행 요약에는 시각·HTTP 상태·판정만 남긴다. GitHub 일정은 혼잡할 때 늦거나 빠질 수 있다. 실행은 겹치지 않으며 실행 중 1개와 대기 1개까지만 유지되고, 그 사이 새 일정이 오면 기존 대기 실행은 취소된다. 공개 저장소에 60일 동안 활동이 없으면 일정이 꺼지므로 시즌 전 점검에서 워크플로가 켜져 있는지 확인한다. [schedule 이벤트](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [실행 알림](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs) · [동시 실행](https://docs.github.com/en/actions/concepts/workflows-and-actions/concurrency) 같은 판정은 `bash scripts/synthetic-health.sh <base-url>`로 로컬에서 재현하고, `SYNTHETIC_RECHECK_SECONDS`로 재확인 대기를 줄일 수 있다. 남은 일은 Slack secret 등록(선택)과 2단계다. 2단계는 승인된 합성 방에서 사진 읽기·쓰기를 확인하며, 운영 쓰기라 별도 승인이 필요하다.

## 중단과 복구 순서

1. 배포·정리·복사·쓰기 모드 변경을 멈추고 장애 시작 시각, 배포 버전, 쓰기 모드, 복구 지점을 기록한다. D1 전체 복원이나 운영 바인딩 변경이 필요하면 승인된 점검 모드로 두 주소의 사용자 접근과 상태 변경을 막고 진행 중 쓰기가 종료됐는지 확인한다. 대상 계정·D1·R2·배포 버전을 대조한다.
2. **D1 정상, R2 장애.** D1 현재 상태를 유지한다. BLOB과 썸네일, 방·장식 등 D1 기능을 확인한다. D1 용량 여유와 승인을 확인해 [`use-d1`](photo-storage.md#되돌리기와-고아-객체-정리)로 새 사진 쓰기를 돌린다. 전환 전 진행 중이던 R2 쓰기는 세대 검사로 게시가 막힌다. 기존 R2 전용 상세는 R2 접근이나 원본 사본이 돌아와야 열린다. R2가 살아 있고 바이트가 맞으면 4단계의 D1 쓰기 복구 순서대로 `restore` → `verify-d1`을 실행한다. 누락·불일치는 아래 사본 확인으로 넘어간다.
3. **D1 지점과 R2 사본 대조.** 백업 확보 시에는 상태 변경을 멈춘 동일 시점의 UTC·D1 북마크 또는 승인된 독립 D1 사본, Worker 버전, 활성 참조별 객체 키·바이트 수·SHA-256을 담은 비공개 목록과 대응 R2 바이트를 함께 남긴다. 운영 D1 주소에서 승인된 `wrangler d1 time-travel info DB --config <대상-설정> --timestamp <UTC>`로 북마크를 조회할 수 있다. Time Travel은 해당 D1을 되감는 기능이다. 격리 검증에는 미리 확보한 독립 D1 사본을 쓴다. 운영 SQL export는 완료까지 DB 쿼리를 막을 수 있으므로 사용 여부와 시간을 따로 승인받는다. [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) · [D1 SQL export](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/)
4. **격리 복원과 공개 전 검사.** 선택한 지점의 D1을 격리 대상에 되돌리고 버킷의 공개 경로가 없는지 확인한다. 그 D1이 참조하는 키의 바이트를 대응 사본에서 확인해 같은 키로 복원한다. 현재 버킷을 재사용할 수 있다면 기존 객체를 먼저 대조하고, 다른 바이트를 발견하면 별도 대상을 사용한다. 명령마다 새 체크포인트를 사용하고 같은 대상·명령의 체크포인트로 `done: true`까지 실행한다. 누락, 불일치, 설명할 수 없는 건수 차이, 외부 접근 가능성이 하나라도 있으면 접근 제한을 유지한다.
   - 모든 활성 상세에 R2 참조가 있고(`status`에서 `d1_details = both`) R2를 검증하는 경우 `verify`로 실제 SHA-256을 확인하고 보존 중인 D1 BLOB과 바이트를 대조한다. 페이지의 `matched` 합계는 `r2_details`와 같아야 한다.
   - D1 전용 상세가 섞여 있거나 D1 쓰기로 복구하는 경우 `status`에서 `r2_writes = 0`을 확인하고 필요하면 먼저 `use-d1`을 실행한다. `restore`로 R2 참조의 바이트를 대조하고 필요한 D1 BLOB을 채운 뒤, 별도 체크포인트의 `verify-d1`으로 R2 대조와 D1 사본 검사를 마친다. `restore`의 `matched` 합계는 `r2_details`와, `verify-d1`의 합계는 `d1_details`와 같아야 한다. 최종 `status`에서 `r2_writes = 0`, `r2_details = both`를 확인한다. D1 전용 상세에 `verify`를 실행하면 R2 참조가 없어 오류로 멈춘다.
5. 시점 이후 방 입장 코드 교체, 참여자 내보내기, 사진 내리기를 현재 상태나 신뢰할 수 있는 비공개 기록과 대조해 재적용한다. 더 오래된 정상 지점에도 이후 철회된 권한이 살아 있을 수 있다. 재구성할 근거가 부족하면 해당 데이터에 대한 접근을 재개하지 않는다. 원격 Time Travel 실행을 따로 승인받은 경우 복원 직전 북마크와 실행 결과가 돌려준 되돌리기용 북마크를 보존한다. 선택한 지점 이후의 방·카드·선물·장식 쓰기도 잃을 수 있으므로 복원 범위와 손실을 승인자에게 먼저 확인한다.
6. 승인된 합성 방에서 두 주소의 health, 현재 참여자의 썸네일·상세·쓰기·재시도, 다른 방·내보낸 세션의 404, 내린 사진의 비노출을 확인한다. 저장소 집계와 권한 검사 결과가 맞으면 접근을 재개한다. R2 쓰기 재전환은 [기존 절차](photo-storage.md#되돌리기와-고아-객체-정리)를 따라 진행한다.

## 복구 목표 초안과 시즌 종료

| 범위 | 제안 | 조건 |
| --- | --- | --- |
| 썸네일·방 기능 유지와 사진 신규 쓰기 재개 | 감지부터 30분 안 | D1이 정상이고 BLOB 여유와 쓰기 전환 승인이 있다. 현재 D1 기준으로 완료 응답을 받은 데이터의 손실 목표는 0이다. |
| 상세 열람까지 정상화 | 감지부터 2시간 안 | 대응 R2 사본을 확보했거나 R2가 돌아왔고 체크섬·권한이 일치한다. 운영 데이터량의 전송·검증 시간과 승인 대기까지 포함해 다시 측정한다. |
| D1·R2를 함께 과거 시점으로 복귀 | 평시 최대 24시간, 12월 24~25일 최대 1시간의 변경 손실을 검토 | 그 간격 이내에 검증된 D1·R2 쌍을 확보할 수 있어야 한다. D1 북마크만 있으면 R2 손실 범위는 정할 수 없다. 권한 철회와 내리기는 손실 허용 대상에서 제외한다. |

훈련 시간은 로컬의 작은 합성 표본 기준이다. 백업 주기·보관 기간·비용과 복구 목표는 운영 적용 전에 확정한다. 시즌 종료 뒤 마지막으로 검증한 D1·R2 쌍, 보호해야 할 최신 권한과 삭제 상태, 다음 시즌까지의 보관 비용·기간, 고아 객체 대기 수를 검토한다. 사본 정리는 #74에서 별도로 승인받으며, 보관할 복구 지점이 참조하는 객체의 보호를 확인한 뒤 실행한다.

## 시행 범위

격리된 로컬 훈련에서 빌드한 Worker와 workerd D1·R2를 사용했다. D1 시점은 SQLite 백업을 별도 로컬 D1에 열어 재현했다. R2는 지점에 맞는 합성 바이트를 별도 파일에 저장하고 비어 있는 로컬 R2에 복원했다. 권한 거절, 지점 이후 쓰기 손실, 지점 이후 내보내기 재적용을 확인했다. 실행별 시간과 응답·바이트 판정은 스크립트에 출력된다. 고정 Wrangler의 로컬 SQL export를 빈 D1에 그대로 가져오는 시도는 `photos`를 읽는 시점에 참조 테이블 `photo_objects`가 없어 실패했다. 승인된 운영 사본의 추출·복원 경로는 별도 검증이 필요하다.

운영 데이터·버킷·권한 조회나 변경, 운영 백업, Cloudflare Time Travel, 배포, 알림 설정과 수신 시험, 운영 사본 삭제는 승인 후 검증할 항목이다.
