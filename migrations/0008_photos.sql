-- Pixels v1: 64 × 48 one-byte palette indexes. Null pixels keep the ID retired after removal.
create table photos (
  sequence integer primary key,
  id text not null,
  room_id text not null references rooms (id),
  author_id text not null,
  pixels blob check (pixels is null or (typeof(pixels) = 'blob' and length(pixels) = 3072)),
  unique (room_id, id),
  foreign key (author_id, room_id) references participants (id, room_id)
);

-- Browse and count only active photos, even after repeated add/remove cycles.
create index photos_active_room on photos (room_id, sequence desc) where pixels is not null;
create index photos_active_author on photos (author_id, room_id) where pixels is not null;

create trigger participants_hide_photos
after update of removed_at on participants
when old.removed_at is null and new.removed_at is not null
begin
  update photos set pixels = null
   where author_id = new.id and room_id = new.room_id and pixels is not null;
end;
