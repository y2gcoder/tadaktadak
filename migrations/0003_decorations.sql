-- 트리 장식(#8). 장식 하나가 한 행이다. 각자 자기 행만 쓰므로 두 사람이 함께 저장해도 서로의 장식을 덮어쓰지 않는다.
-- 소유자(participant_id)는 서버가 세션으로 확인한 참여자이고, (participant_id, room_id) 외래 키로 같은 방 참여자만 가리킨다.
-- id는 화면이 만든 UUID라 응답을 잃고 다시 보낸 추가도 한 행만 만든다.
-- 좌표는 거실 그림(128×144) 픽셀 단위다. 트리 위인지는 Worker가 shared/decorations.ts 규칙으로 확인하고, 여기서는 그림 범위만 막는다.
create table decorations (
  id text primary key,
  room_id text not null references rooms (id),
  participant_id text not null,
  kind text not null check (kind in ('ball', 'star', 'bell', 'heart')),
  x integer not null check (x between 0 and 127),
  y integer not null check (y between 0 and 143),
  -- 서버가 옮길 때마다 1씩 올리는 번호. 옮기기는 화면이 본 번호와 같을 때만 반영한다(기기 시계와 무관한 순서).
  version integer not null default 1 check (version >= 1),
  created_at text not null,
  updated_at text not null,
  foreign key (participant_id, room_id) references participants (id, room_id)
);

create index decorations_room on decorations (room_id, created_at);
create index decorations_participant on decorations (participant_id);
