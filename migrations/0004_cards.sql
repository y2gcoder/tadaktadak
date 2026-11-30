-- 카드는 방 안의 서로 다른 참여자 사이에 여러 장을 보낼 수 있다.
create table cards (
  id text primary key not null,
  room_id text not null references rooms (id),
  sender_id text not null,
  recipient_id text not null,
  body text not null check (length(body) between 1 and 500),
  created_at text not null,
  check (sender_id <> recipient_id),
  foreign key (sender_id, room_id) references participants (id, room_id),
  foreign key (recipient_id, room_id) references participants (id, room_id)
);

create index cards_inbox on cards (room_id, recipient_id, created_at, id);
