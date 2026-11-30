-- 개인 재입장 코드(#6). 방 입장 코드(rooms.code, 방 전체가 공유, 새 참여자 입장용)와 달리 참여자 한 명만 아는 코드다.
-- 다른 브라우저에서 개인 코드 하나만 넣으면 서버가 그 참여자와 방을 찾아 그 브라우저 세션을 잇는다. 방 입장 코드가 바뀌어도 쓸 수 있다.
--
-- 원문은 어디에도 그대로 두지 않는다.
-- - personal_code_hash: 재입장할 때 찾는 값. SHA-256("tadak-personal-code:v1:" || 코드). 모든 방을 통틀어 고유하다(아래 인덱스).
-- - personal_code_box: 원래 브라우저에서 코드를 다시 보여 주려고 세션마다 따로 암호화해 둔 값(AES-GCM). 키는 그 브라우저의
--   세션 쿠키 토큰에서 만든다(HKDF). DB에는 토큰의 해시만 있으므로 DB만으로는 풀 수 없고, 코드를 아는 브라우저만 다시 본다.
-- 이 마이그레이션 전에 들어온 참여자는 personal_code_hash가 비어 있고, 자기 세션으로 처음 코드를 볼 때 발급한다.
--
-- 내보내기(#11) 경계: 재입장·개인 코드 조회·방 조회는 모두 participants 행을 거친다(worker/reentry.ts의 findByPersonalCode,
-- worker/rooms.ts의 loadRoomState). 내보낸 참여자를 이 세 경로에서 거르면 그 참여자의 기존 세션과 개인 코드가 함께 무효가 된다.
alter table participants add column personal_code_hash text;

create unique index participants_personal_code on participants (personal_code_hash)
  where personal_code_hash is not null;

alter table participant_sessions add column personal_code_box text;
