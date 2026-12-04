# 사진 상세 저장소 전환

이 절차는 [#74](https://github.com/y2gcoder/tadaktadak/issues/74)의 운영 작업용이다. 버킷 생성과 비용, 운영 배포, 자격 증명·권한 변경, 운영 조회·복사·정리·복구는 각각 승인된 범위에서 실행한다.

시즌 전 점검, 장애 분류와 D1 지점·R2 사본 대조는 [시즌 사진 저장소 점검과 복구](photo-recovery.md)를 따른다.

## 저장과 열람

D1에는 방·작성자·순서를 담은 사진 행, 활성 상태를 나타내는 3,072바이트 썸네일, 상세 객체 참조와 SHA-256을 둔다. 새 v2 상세는 처음에는 D1에 저장한다. R2 활성화 뒤에는 4바이트 치수와 팔레트 인덱스 그대로 비공개 R2에 저장한다. v1 사진의 상세 요청에는 원래 64×48 픽셀을 준다. 기존 상세 BLOB은 복사 뒤에도 D1 사본을 먼저 읽으므로 D1 사본 정리 전까지 R2를 사용할 수 없는 경우에도 열 수 있다. 새 R2 사진은 D1 권한 검사 → R2 바이트·SHA-256 검사 → D1 권한 재확인을 거쳐 내려준다.

R2 모드의 업로드는 D1에 UUID 객체의 쓰기 후보를 기록하고, R2에 `If-None-Match: *`로 새 객체를 생성한 뒤, 별도 D1 batch에서 가시화한다. 마지막 batch가 회원 상태·6장 한도·객체 후보·쓰기 모드 세대를 다시 확인한다. 같은 사진 ID의 요청이 경쟁하면 한 행만 생기며, 재시도 때 작성자와 썸네일·상세가 같으면 같은 사진을 돌려준다. 진행 중인 ID를 작성자나 방장이 내리면 그 요청도 은퇴하며, 내보낸 참여자의 쓰기는 마지막 batch가 거절한다. 내리기와 내보내기는 D1에서 썸네일·BLOB·R2 참조를 함께 끊는다. 객체 삭제는 그 뒤에 별도 명령으로 진행한다. [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) · [R2 Workers 조건부 쓰기](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#conditional-operations) · [R2 조건부 쓰기의 일관성](https://developers.cloudflare.com/r2/reference/consistency/#conditional-writes)

## 운영 적용 순서

1. 평소와 같이 수동 `deploy`를 실행할 수 있다. R2 변수가 비어 있고 활성화 이력이나 참조가 없으면 Worker에는 D1만 붙인다. `0010_photo_objects.sql`은 스키마를 확장하며 v2 쓰기 모드는 D1로 시작한다. 배포는 D1 대상 확인 직후 확장 전 또는 확장된 스키마를 점검하고, 마이그레이션 뒤 확장된 상태를 다시 확인한다. R2를 활성화한 이력이나 R2 참조가 있으면 변수 누락을 거절한다. D1 쓰기로 되돌린 뒤에도 이 검사를 적용한다.
2. 별도 승인을 받은 뒤 현재 배포 버전과 D1 복구 지점을 기록하고 사진 전용 R2 버킷을 준비한다. Cloudflare에서 계정·D1 ID·버킷 이름을 대조하고 Public Development URL과 연결된 Custom Domains가 없는지 확인한다. 데이터 보존·비용을 확인하고, 수동 객체 정리 담당자와 주기를 활성화 전에 정한다. 승인자가 GitHub `production`에 `CLOUDFLARE_PHOTO_R2_BUCKET`을 넣고 기존 수동 배포를 실행한다. 자동 리소스 생성은 꺼져 있다. 배포 성공과 운영 Worker의 `PHOTO_DETAILS` 바인딩을 확인하고 승인된 확인 방에서 기존 D1 상세의 읽기·쓰기를 점검한다. 배포가 모두 끝나고 다른 배포가 시작되기 전에 `use-r2 --remote`를 실행한다. 배포와 쓰기 모드 전환은 겹쳐 실행하지 않는다. 활성화 뒤 썸네일·R2 상세·재시도·내리기·방 밖 요청을 확인한다. 오류가 보이면 복사 전에 복구 절차를 시작한다. [버킷 공개 경로](https://developers.cloudflare.com/r2/buckets/public-buckets/) · [Wrangler 자동 생성](https://developers.cloudflare.com/changelog/post/2025-10-24-automatic-resource-provisioning/)
3. `status`의 활성 수·D1 상세 수와 바이트·R2 참조 수를 기록한다. `copy`를 작은 페이지로 끝까지 진행한다. 실패한 페이지는 같은 체크포인트로 재실행한다. 성공한 페이지의 `copied`는 신규 참조 수다. `matched`와 `bytes`는 이미 참조하던 행도 포함해 대조한 수와 바이트다. `skipped`는 처리 중 내려가거나 내보내기로 숨겨진 행이다. 가시성·ID·작성자·정렬은 원래 D1 행을 유지한다.
4. 새 체크포인트로 `verify`를 처음부터 진행하고 `status`를 다시 읽는다. 활성 상세마다 R2의 실제 바이트로 SHA-256을 다시 계산하고, D1 BLOB 사본이 있으면 바이트까지 비교한다. `d1_details = both`이고 검증한 상세 수가 `r2_details`와 맞아야 한다. 실행 중 추가·내리기로 수가 달라지면 새 체크포인트로 다시 비교한다. 요청 오류, 누락, 체크섬·바이트 불일치, 설명할 수 없는 건수 차이가 있으면 정리를 멈추고 사본을 보존한다.
5. 복사와 검증이 통과해도 D1 사본은 관찰 기간 동안 보존한다. BLOB 정리는 별도 승인으로 실행한다. 적용 전에 승인받은 복구 저장소에서 기존 및 신규 R2 바이트를 복구할 수 있는지 확인하고, D1 복구 지점도 별도 격리 환경에서 검증한다. `prune`은 대조한 활성 행의 D1 BLOB만 지우고 R2 참조는 보존한다. 완료 뒤 `status`의 `d1_details = 0`, 새 `verify`의 상세 수·바이트, 승인된 방의 혼합 열람을 확인한다. 이 단계에서 테이블은 유지한다.

## 운영 명령

작업자는 승인된 작업용 자격 증명의 1Password 참조를 `.env.tpl`에 설정해 `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_PHOTO_R2_BUCKET`을 전달한다. 작업 명령은 로컬 Node에서 실행된다. Wrangler의 인증된 원격 바인딩 프록시로 지정 D1과 R2에 연결하므로 프록시 세션 및 해당 데이터 작업에 필요한 권한을 배포 토큰과 별도로 확인한다. 앱 Worker의 라우트에는 관리 기능이 없다. 승인된 계정과 대상인지 확인한 뒤, 먼저 읽기 전용 `status`로 연결과 쓰기 모드를 본다. 비용과 지연을 관찰하며 페이지 사이 간격을 둔다. [Wrangler 프록시 API](https://developers.cloudflare.com/workers/wrangler/api/#getplatformproxy) · [원격 바인딩](https://developers.cloudflare.com/workers/local-development/#remote-bindings)

```sh
op run --env-file=.env.tpl -- mise exec -- node scripts/photo-storage.mjs status --remote
# 승인된 바인딩 배포가 끝난 뒤 쓰기를 전환한다.
op run --env-file=.env.tpl -- mise exec -- node scripts/photo-storage.mjs use-r2 --remote
op run --env-file=.env.tpl -- mise exec -- node scripts/photo-storage.mjs copy --remote --checkpoint <비공개-디렉터리>/copy.json --limit 12
```

- `copy`, `verify`, `prune`, `restore`, `verify-d1`, `count-orphans`, `gc-objects`는 한 호출에 한 페이지를 처리한다. 같은 대상·명령의 체크포인트로 `done: true`까지 실행한다. 다른 작업·재검증에는 새 파일을 사용한다. `--limit` 기본값은 12, 최대 25다.
- 체크포인트는 실행 성공 뒤 권한 0600으로 교체한다. 페이지 중간에 끝나도 직전 성공 페이지부터 다시 진행하며 이미 이전한 객체의 일치 여부를 확인한다. 같은 체크포인트를 여러 작업자가 공유하면 진행 기록이 어긋날 수 있으므로 한 번에 한 작업자가 실행한다. 공개 기록에는 건수·바이트 합계와 판정만 넣는다.
- 로컬 합성 검증은 `--remote` 자리에 `--persist-to <임시 상태 디렉터리>`를 준다. Wrangler 마이그레이션·앱과 같은 로컬 상태를 쓴다. [로컬 D1·R2 데이터](https://developers.cloudflare.com/workers/local-development/local-data/)

## 되돌리기와 고아 객체 정리

1. 사본 정리와 쓰기 모드 전환을 중단한다. 활성 상태의 사진을 포함한 다른 방 데이터를 보존하려면 운영 DB 전체를 과거 시점으로 되감기보다 현재 DB에서 다음 절차를 진행한다.
2. 승인된 `use-d1 --remote`로 쓰기를 D1로 바꾼다. 과거 세대에 시작한 업로드는 다시 R2 쓰기를 켜도 R2 참조를 공개할 수 없다. 전환 전 공개된 신규 R2 사진은 계속 읽힌다. `restore`로 R2에만 있던 현재 활성 상세를 원래 `photo_details` 형식으로 복원한다. D1의 활성 조건을 다시 확인하므로 삭제되거나 내보낸 작성자의 사진은 복원하지 않는다. 객체가 없거나 불일치하면 원본 바이트를 복구할 때까지 여기서 멈춘다.
3. R2 버킷과 Worker 바인딩을 유지한 상태로 새 체크포인트에서 `verify-d1`을 끝까지 실행한다. `status`에서 `r2_writes = 0`, `r2_details = both`인지 확인한다. 이전 Worker 버전으로 돌아갈 경우 이 조건을 확인하고 나서 승인된 버전 롤백을 진행한다. 확장 스키마와 버킷은 복구가 확인될 때까지 보존한다. 다시 R2 전환할 때는 새 Worker를 배포하고 `use-r2` 뒤 D1에서 늘어난 상세의 복사·검증을 반복한다.
4. 고아 객체 정리는 운영자가 정한 주기에 직접 실행한다. 자동 회수는 없으므로 다음 실행 전까지 접근이 차단된 객체도 버킷에 남을 수 있다. 별도 승인된 정리 시 `gc-stages`를 `done: true`까지 실행한다. 1시간 이상 된 후보 중 D1의 사진이 가리키지 않는 것만 삭제한다. 만료된 후보는 이후 지연된 업로드가 완료돼도 게시할 수 없다. `gc-objects`는 전용 접두사 내에서 후보가 없어진 객체를 삭제한다. 삭제 요청이 실패하면 같은 페이지를 재실행한다. 정리 뒤 도착한 업로드까지 회수하려면 다음 실행에서 새 체크포인트로 다시 훑는다. 활성 객체 및 모르는 접두사의 객체는 보존한다.

`mise run check`가 실제 로컬 workerd의 D1·R2로 복사·재개·불일치·동시 삭제·실패·복구·고아 정리를 확인한다. 브라우저 여정과 실기기 구분은 [사진 액자 검증](../.agents/skills/verify-tadaktadak/features/photo-frame.md)에 있다.
