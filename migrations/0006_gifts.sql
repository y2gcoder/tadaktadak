-- 트리 아래 방 전체 선물(#25). 참여자는 짧은 글을 담은 선물을 여러 개 남길 수 있고, 공개 시각(카드와 같다)부터 방의 참여자 모두가 읽는다.
-- id는 화면이 만든 값이라 응답을 잃고 다시 보낸 요청도 한 행만 만든다. 보낸 사람은 서버가 세션으로 확인한 참여자다.
create table gifts (
  id text primary key not null,
  room_id text not null references rooms (id),
  sender_id text not null,
  body text not null check (length(body) between 1 and 200),
  created_at text not null,
  foreign key (sender_id, room_id) references participants (id, room_id)
);

create index gifts_room on gifts (room_id, created_at, id);
