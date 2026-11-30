-- 방, 브라우저 세션, 참여자, 입장 시도 제한(#5).
-- 방 접근은 "서버가 발급한 세션 → 참여자 → 방" 관계로만 판단한다. 요청이 보낸 참여자 ID는 신원으로 쓰지 않는다.

-- 입장 코드는 숫자 8자리 문자열이다(앞자리 0 허용). 방마다 고유하다.
create table rooms (
  id text primary key,
  code text not null unique check (length(code) = 8 and code not glob '*[^0-9]*'),
  created_at text not null
);

-- 브라우저 하나에 세션 하나. 쿠키에는 토큰 원문을, DB에는 SHA-256 해시만 둔다.
create table browser_sessions (
  id text primary key,
  token_hash text not null unique,
  created_at text not null
);

create table participants (
  id text primary key,
  room_id text not null references rooms (id),
  name text not null check (length(name) between 1 and 12),
  role text not null check (role in ('owner', 'member')),
  joined_at text not null,
  unique (id, room_id)
);

create index participants_room on participants (room_id);

-- 세션이 어느 방에서 어느 참여자인지. 한 세션은 방마다 참여자 하나다.
-- 후속 이슈의 개인 재입장 코드는 같은 참여자에 다른 세션을 이어 붙이는 방식으로 쓴다.
create table participant_sessions (
  session_id text not null references browser_sessions (id),
  room_id text not null,
  participant_id text not null,
  created_at text not null,
  primary key (session_id, room_id),
  foreign key (participant_id, room_id) references participants (id, room_id)
);

create index participant_sessions_participant on participant_sessions (participant_id);

-- 고정 창 시도 횟수. key_hash는 클라이언트 IP의 SHA-256이고, 창이 지난 행은 다음 기록 때 지운다.
create table rate_limits (
  scope text not null,
  key_hash text not null,
  window_start integer not null,
  count integer not null,
  primary key (scope, key_hash, window_start)
);
