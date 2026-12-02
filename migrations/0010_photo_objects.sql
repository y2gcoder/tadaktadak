create table photo_objects (
  object_key text primary key,
  sha256 text not null check (length(sha256) = 64),
  room_id text not null,
  photo_id text not null,
  author_id text not null,
  created_at integer not null default (unixepoch()),
  foreign key (author_id, room_id) references participants (id, room_id)
);

create index photo_objects_by_photo on photo_objects (room_id, photo_id);

alter table photos add column detail_key text references photo_objects (object_key);
create unique index photos_detail_key on photos (detail_key) where detail_key is not null;

create trigger photos_unlink_object
after update of pixels on photos
when old.pixels is not null and new.pixels is null and new.detail_key is not null
begin
  update photos set detail_key = null where sequence = new.sequence;
end;

-- Rollback first fences unfinished R2 publications, then restores D1 copies.
create table photo_storage (
  singleton integer primary key check (singleton = 1),
  r2_writes integer not null check (r2_writes in (0, 1)),
  write_generation integer not null default 0
);
insert into photo_storage (singleton, r2_writes) values (1, 0);
