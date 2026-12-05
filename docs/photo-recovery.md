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
| `synthetic_check_failed`(Cron 합성 점검) | `check=d1`이면 D1 바인딩·D1 지표·사진 저장 상태 행, `check=r2`의 `binding_missing`이면 배포의 `PHOTO_DETAILS` 바인딩, `request_failed`이면 R2 상태·지표, `check=worker`면 Worker 오류 |

애플리케이션이 기록하는 사진 오류 이벤트의 필드는 `event`와 `operation`·`reason` 또는 `event`와 `method`다. 기존 설정에서 호출 로그와 트레이스는 꺼져 있고 URL 쿼리 문자열은 제거된다. 2026-12-05 훈련에서 저장된 `photo_r2_failed` 이벤트를 열어 보니 앱 필드(`level`·`event`·`operation`·`reason`) 외에 Cloudflare가 붙인 `$workers`(Worker 이름·버전, 이벤트 종류, 요청 메서드·URL·경로)와 `$metadata`(요청·트레이스 식별자, 트리거, 시각, 수준, 오류, 계정 등)가 있었고, 요청 헤더·쿠키·IP 필드는 없었다(관측). 같은 이벤트의 URL·경로·트리거에서 방 ID와 사진 ID 자리는 `REDACTED`로 표시됐다(관측). Cloudflare 문서는 Tail 이벤트의 URL에서 ID 모양 문자열을 기본으로 가린다고 적지만 저장 로그에 대한 설명은 아니다. [Tail 처리기](https://developers.cloudflare.com/workers/runtime-apis/handlers/tail/) 이 가림은 ID 모양 판별에 기대므로 사진 API 경로에는 ID가 아닌 식별 가능한 문자열(이름·코드 등)을 넣지 않는다. 공유 기록에는 집계와 판정만 남긴다. 사용이 없는 시간에는 아래 Cron 합성 점검이 D1과 R2의 응답을 확인한다. 사진 쓰기는 승인된 합성 방에서 직접 확인한다.

시즌 중 알림은 같은 사진 실패 경로의 로그가 15분 동안 3건 이상이거나 5분 간격 합성 점검의 실패 로그가 15분 안에 2건 이상이면(사이에 성공이 끼어도) 담당자에게 알리는 것이다. 한 건도 바로 조회할 수 있고, 바인딩 누락·데이터 불일치가 합성 점검에서 확인되면 추가 발생을 기다리지 않고 확인한다. 요청이 적어 비율이 크게 출렁이는 점과 한 번의 재시도로 끝나는 오류를 고려했다. 배포 직후와 크리스마스 자정 전후에는 운영자가 합성 점검 결과를 직접 확인한다. 담당자는 저장소 운영자(`@y2gcoder`)다. 별도 백업 담당자는 없다. 운영자 본인이 유일한 담당자이며 부재 중에는 대응이 늦어진다. 운영 모니터의 실제 발송이 검증되기 전에는 운영자가 직접 로그와 합성 경로를 점검한다.

로그 알림은 Cloudflare Monitors(베타)의 Threshold 모니터로 둔다. 모니터는 SQL API 쿼리를 정해진 주기로 평가해 조건을 만족하면 알린다. [Monitors](https://developers.cloudflare.com/notifications/monitors/) 이 계정에서 Monitors와 Workers Logs 데이터셋을 쓸 수 있고, Query builder의 필터 목록에는 앱 필드가 나오지 않아 Custom SQL을 썼다(관측). 실패 경로마다 `event`·`operation` 값을 바꿔 모니터를 하나씩 만든다.

```sql
SELECT COUNT(*) AS value
FROM logs.workersLogs
WHERE scriptName = '<Worker 이름>'
  AND attributes['event'] = 'photo_r2_failed'
  AND attributes['operation'] = 'read'
```

SQL 안에 `timestamp` 조건을 넣으면 422로 거절됐다(관측). 시간 범위는 모니터 설정이 정한다. 채택한 설정은 1분마다 평가, `Average over 15m`, `>= 0.19`다. 값은 1분당 건수의 15분 평균이므로 15분 합계 3건 이상과 같은 뜻이고, 2건(약 0.13)은 울리지 않는다. 처음 시험한 `Average over 1m`, `>= 3`은 같은 분 안의 3건이 저장된 뒤에도 25분 동안 알리지 않았다(관측). 모니터 화면의 쿼리 미리보기 설명으로는 모니터가 1분 구간이 끝나는 시각에 그 구간을 평가하는데, 로그 수집이 그보다 늦어 놓친 것으로 추정한다. 15분 창에서는 3건을 낸 지 약 3분 뒤 알림이 시작됐고(결과값 0.214) Slack과 메일 모두 약 6분 뒤 도착했다(관측).

수신처는 메일 1개와 전용 채널의 Slack Incoming Webhook 1개다. 웹훅 주소는 비밀값으로 다룬다. Test 발송은 Slack과 메일 모두 도착했다(관측). 본문에는 정책 이름, Trigger 종류, 결과값, 시작 시각, 정책 편집 링크, 알림 종류, 계정 식별자(또는 계정 이름)가 있고 방·사진 ID, 요청 URL, 로그 원문은 없었다(관측). 계정 식별자가 들어 있으므로 알림 본문을 공유 기록에 그대로 붙이지 않는다.

저장 로그 훈련은 배포된 훈련 Worker를 호출해야 한다. `wrangler dev --remote` 미리보기의 로그는 Workers Logs에 저장되지 않는다. 고정한 Wrangler 4.164.0이 미리보기 업로드에서 observability 설정을 빼기 때문이다(소스 확인). 훈련에서는 로컬 `wrangler dev`로 띄운 호출용 Worker가 원격 서비스 바인딩으로 훈련 Worker를 불렀다. 공개 경로·배포·설정 변경 없이 합성 방의 사진 상세를 세 번 실패시켜 `photo_r2_failed`(`read`, `object_unavailable`) 3건이 저장된 것을 대시보드에서 확인했다(관측). [서비스 바인딩](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)

2026-12-05에 운영 Worker용 모니터 4개를 같은 SQL 형태와 설정, 반복 알림 1시간, 같은 수신처로 만들었다. `photo_r2_failed`의 `read`·`write`(`tadaktadak-photo-r2-read-15m-3`, `tadaktadak-photo-r2-write-15m-3`)와 `photo_request_failed`(`tadaktadak-photo-request-failed-15m-3`), `d1_health_check_failed`(`tadaktadak-d1-health-failed-15m-3`)이고, 뒤의 두 개에는 `operation` 조건이 없다. 생성 화면 미리보기에서 최근 1시간 결과는 0이었고, 운영 로그로 실제 발송은 시험하지 않았다(관측). 같은 날 `main`의 `94dec64`(#85·#86 병합)를 운영에 배포해 사진 실패 로그도 운영에서 남는다. 훈련 모니터는 삭제했다. 아래 Cron 합성 점검 모니터까지 운영 모니터는 5개이고 모두 켜져 있다. 이 계정은 Monitors의 custom analytics 정책을 5개까지만 만들 수 있어 여섯 번째 생성이 `this account can have at most 5 custom analytics policies`로 거절됐다(관측). 새 알림이 필요하면 기존 모니터를 지우거나 조건을 합쳐야 한다.

### Cron 합성 점검

요청이 없는 시간의 장애는 운영 Worker의 [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/)(`*/5 * * * *`, UTC)가 잡는다. 처리기 [`worker/synthetic-check.ts`](../worker/synthetic-check.ts)는 D1 쿼리 1회로 사진 저장 상태 행을 읽는다. 배포 가드와 같은 규칙([`shared/photo-storage.ts`](../shared/photo-storage.ts))으로 R2가 필요한 상태(R2 쓰기 모드, 활성화 이력, R2 참조 중 하나)일 때만 사진 R2에 고정 키 `synthetic-check/absent`의 HEAD를 1회 보낸다. 사진 객체(`photos/v2/`) 밖의 없는 키라 사용자 데이터를 읽지 않고, 쓰기 점검은 하지 않는다. 성공하면 로그를 남기지 않는다. 실패하면 사용자 요청 이벤트와 섞이지 않게 `synthetic_check_failed` 한 건을 `check`(`d1`·`r2`·`worker`)와 `reason`(`binding_missing`·`request_failed`)으로 남긴다. D1 오류·10초 시간 초과·예상 밖 상태는 `d1`, R2가 필요한데 바인딩이 없으면 `r2`의 `binding_missing`, HEAD 오류·시간 초과는 `r2`의 `request_failed`다. D1을 읽지 못하면 R2가 필요한지 알 수 없으므로 R2는 보지 않는다. 그래서 한 번 실행에 최대 1건이다. 점검 밖의 예외도 `worker` 한 건으로 남기고 처리기는 예외 없이 끝난다. 원본 예외 메시지·키 이름·ID는 남기지 않는다. 배포(`scripts/deploy.ts`)는 빌드 설정의 Cron이 이 일정 그대로인지, `wrangler deploy` 결과의 대상이 `workers.dev` 주소와 `schedule: */5 * * * *`인지 확인한다. Wrangler로 배포하면 대시보드에서 따로 만든 Cron은 설정 파일의 일정으로 바뀐다.

이 점검은 Worker가 실행되는 한에서 D1 상태 조회와 R2 응답을 본다. Cloudflare 전체나 Cron 실행 자체가 멈추면 로그가 없어 알림도 없다. 공개 경로·정적 자산·커스텀 도메인, 실제 사진 객체의 바이트, R2 쓰기, `photo_request_failed` 경로도 보지 않는다. 고정 키 HEAD는 연결된 버킷에 닿는지만 보므로 다른 정상 버킷이 잘못 연결돼도 정상으로 보이며, 그 경우는 실제 사진 읽기(사용자 요청의 `photo_r2_failed` 모니터나 수동 점검)에서 잡힌다. 이 범위는 아래 GitHub 보조 확인과 사용자 요청 로그 모니터가 맡는다.

#87(`794522c`) 운영 배포 뒤 모니터 `tadaktadak-synthetic-check-failed-15m-2`를 아래 SQL과 설정으로 만들었다. 다른 모니터와 같이 1분마다 평가, `Average over 15m`, 반복 알림 1시간, 같은 수신처를 쓰고 임계값은 `>= 0.12`다. 조건은 연속 실패가 아니라 15분 안의 실패 로그 2건이다. 15분 창에 5분 간격 실행이 최대 3번 들어가므로 실패 2건이면 2/15(약 0.13)로 울리고 1건(약 0.07)은 울리지 않는다. 실패 사이에 성공이 한 번 낀 경우(10분 간격 2건)도 같은 창에 들어 울린다. 훈련 Worker의 실패 로그에 같은 SQL과 조건을 걸어 생성 화면 미리보기로 보니 1건 구간은 약 0.07로 임계선 아래, 2건째부터 약 0.13으로 임계선 위였다(관측). 모니터 한도 때문에 훈련용 모니터는 저장하지 않았고, 이 모니터의 Slack·메일 도착은 시험하지 않았다. 전달 경로는 같은 날 `photo_r2_failed` 훈련 모니터로 확인했다. 장애가 시작된 뒤 첫 실행까지 최대 5분, 두 번째 실패까지 5분, 훈련에서 잰 로그 뒤 도착 시간(약 6분)을 더해 알림까지 약 11~16분으로 추정한다.

```sql
SELECT COUNT(*) AS value
FROM logs.workersLogs
WHERE scriptName = '<Worker 이름>'
  AND attributes['event'] = 'synthetic_check_failed'
```

한도는 2026-12-05에 공식 문서로 확인했다. Workers Free는 계정당 Cron Trigger 5개, Cron 호출당 CPU 10ms(Paid는 기본 30초), 벽시계 시간 15분이다. CPU에는 D1·R2 응답 대기가 들어가지 않는다. [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/) 5분 간격은 하루 288회다. D1 상태 쿼리는 로컬에서 한 번에 `rows_read` 2였고(기본 키와 `photos_detail_key` 부분 인덱스), 하루 수백 행으로 Free의 하루 500만 행에 비해 작다. Free는 2026-09-01부터 하루 행 한도를 넘으면 쿼리가 실패하며, 그때는 이 점검도 `d1` 실패로 알린다. [D1 가격](https://developers.cloudflare.com/d1/platform/pricing/) · [D1 무료 한도 적용](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/) R2 HEAD는 Class B 작업이며 Free에 월 1천만 건이 포함된다. R2가 필요한 상태에서 월 약 8,900건이다. [R2 가격](https://developers.cloudflare.com/r2/pricing/) 로그는 2026-12-01부터 Observability 요금을 따른다. Free는 하루 0.5GB까지 수집하고 넘으면 그날 수집을 멈추므로, 그동안의 실패 로그는 알림으로 이어지지 않는다. 이 점검은 실패 때만 하루 최대 288건을 남긴다. [Observability 가격](https://developers.cloudflare.com/observability/pricing/) 문서로 확정하지 못한 것은 2026-12-05 배포 뒤 대시보드와 Actions에서 다음처럼 확인했다(시각은 UTC, 모두 관측).

- 배포: `deploy` 워크플로가 `794522c`로 성공했다. 배포 대상에 `schedule: */5 * * * *`가 있었고 두 공개 주소의 앱 셸과 `/api/health`가 정상이었다. Worker 단위 `Editor` 운영 배포 토큰으로 Cron 일정이 등록됐다.
- 운영 실행: 운영 Worker 설정에 Cron `Every 5 minutes`가 보였고, 첫 실행은 13:45:30에 Cron Events `Success`, CPU 1.3ms였다.
- 실패 로그 저장: 같은 빌드를 사진 R2 바인딩 없이 Cron과 함께 공개 경로가 없는 훈련 Worker에 13:51에 올리고 14:22에 원래 버전으로 되돌리며 Cron을 지웠다. 14:00·14:05·14:10·14:15 실행이 모두 Cron Events `Success`(CPU 1.2~3.6ms)였고, 실행마다 Workers Logs에 오류 이벤트가 1건씩 저장됐다. 앱 필드는 `event=synthetic_check_failed`, `check=r2`, `reason=binding_missing`, `level=error`였다. Cloudflare 필드는 `$workers.eventType=scheduled`이고 `$workers.event`에는 `cron`과 `scheduledTime`만, `$metadata`의 트리거는 Cron 식, origin은 `scheduled`였다. 요청 URL·헤더·ID는 없었다. 호출 로그가 꺼져 있어도 scheduled 호출의 `console.error`는 저장된다. 실패 로그를 남긴 실행도 `Success`였으므로 Cron Events는 호출 완료만 보여 주고, 장애 판정은 `synthetic_check_failed` 로그로 본다.
- 미확인: 계정 전체의 Cron Trigger 수가 Free 한도 5개 안인지(다른 Worker 포함), Cron 호출이 Workers Free의 하루 요청 100,000건에 포함되는지(포함돼도 288건).

로컬에서는 `mise run build` 뒤 `mise exec -- node scripts/synthetic-check-flow.mjs`가 빌드한 Worker의 scheduled 처리기를 독립 workerd D1·R2로 실행한다. 실행 중인 개발 서버에는 `curl "<base-url>/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"`로 처리기를 부를 수 있다. [로컬 Cron 시험](https://developers.cloudflare.com/workers/configuration/cron-triggers/#test-cron-triggers-locally)

### GitHub 보조 확인

GitHub Actions [`synthetic-health`](../.github/workflows/synthetic-health.yml)는 Cloudflare 바깥에서 공개 주소를 보는 보조 확인이다. 5분마다(`2-59/5 * * * *`) 공개 주소의 `GET /api/health`를 확인하도록 두었지만, `main`에 병합된 2026-12-05T04:47Z 뒤 최소 5시간 20분 동안 일정 실행이 0건이었고 수동 실행 1회만 성공했다(관측). 그 뒤의 일정 실행은 확인하지 않았다. GitHub 일정은 혼잡할 때 늦거나 빠질 수 있어(문서) 5분 간격 감시로 믿지 않는다. 판정은 응답이 끝까지 전송되고 HTTP 200이며 본문이 표준 JSON(`JSON.parse`) 객체 하나이고 `ok`가 `true`면 정상이다. 첫 점검이 실패하면 같은 실행 안에서 5분 뒤 다시 확인하고, HTTP 점검이 둘 다 실패일 때 실행을 실패로 끝낸다(curl·node가 없는 등의 준비 오류도 실행 실패다). GitHub는 일정을 마지막으로 바꾼 사람에게, 꺼진 일정을 다시 켰다면 다시 켠 사람에게 실패 알림을 보내며, 받는 방식은 그 사람의 알림 설정을 따른다. 저장소 secret `ALERT_SLACK_WEBHOOK_URL`은 등록했다. 값이 맞는지는 실제 2회 연속 실패 전까지 확인할 수 없다. Slack 단계는 판정 스크립트가 남긴 실행 출력으로 2회 연속 실패를 알아보므로, 그 출력 기록이 실패하면 Slack 알림은 생략되고 GitHub 실패 알림만 남는다. 실행 로그는 공개되므로 판정 스크립트 출력과 실행 요약에는 시각·HTTP 상태·판정만 남긴다. 실행은 겹치지 않으며 실행 중 1개와 대기 1개까지만 유지되고, 그 사이 새 일정이 오면 기존 대기 실행은 취소된다. 공개 저장소에 60일 동안 활동이 없으면 일정이 꺼지므로 시즌 전 점검에서 워크플로가 켜져 있는지 확인한다. [schedule 이벤트](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [실행 알림](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs) · [동시 실행](https://docs.github.com/en/actions/concepts/workflows-and-actions/concurrency) 같은 판정은 `bash scripts/synthetic-health.sh <base-url>`로 로컬에서 재현하고, `SYNTHETIC_RECHECK_SECONDS`로 재확인 대기를 줄일 수 있다.

### 남은 일

- 운영 모니터의 실제 발송: `synthetic_check_failed` 모니터와 기존 4개 모두 운영 로그로 Slack·메일 도착을 시험하지 않았다. 운영에서 실패를 만드는 방법은 따로 승인받는다.
- 계정 전체 Cron Trigger 수와 Cron 호출의 하루 요청 수 포함 여부 확인.
- 모니터 5개 한도: 새 실패 경로에 알림을 붙이려면 기존 모니터를 지우거나 조건을 합칠지 먼저 정한다.
- 승인된 합성 방에서 사진 읽기·쓰기를 확인하는 합성 점검(운영 쓰기라 별도 승인).
- 훈련 Worker와 격리 D1·R2 정리(사용자 승인 대기).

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

로그 저장과 알림 수신은 계정의 격리 훈련 Worker에서 시험했다([장애 분류와 알림](#장애-분류와-알림)). Cron 합성 점검은 로컬 workerd에서 R2 불필요·정상·D1 실패·R2 실패를 실행했고, 운영 Worker에서 일정 등록과 실행을, 훈련 Worker에서 실패 로그 저장과 모니터 미리보기를 확인했다. 운영 데이터·버킷·권한 조회나 변경, 운영 백업, Cloudflare Time Travel, 운영 알림의 실제 발송, 운영 사본 삭제는 승인 후 검증할 항목이다.
