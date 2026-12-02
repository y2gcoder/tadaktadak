-- 방마다 장식 목록과 선물 목록의 ETag를 따로 갱신한다. 기존 행은 방 ID와 초기값으로 구분한다.
alter table rooms add column decoration_revision text not null default '0';
alter table rooms add column gift_revision text not null default '0';

create trigger decorations_revision_after_insert
after insert on decorations
when exists (select 1 from participants where id = new.participant_id and removed_at is null)
begin
  update rooms set decoration_revision = hex(randomblob(16)) where id = new.room_id;
end;

create trigger decorations_revision_after_update
after update on decorations
when exists (select 1 from participants where id = new.participant_id and removed_at is null)
begin
  update rooms set decoration_revision = hex(randomblob(16)) where id = new.room_id;
end;

create trigger decorations_revision_after_delete
after delete on decorations
when exists (select 1 from participants where id = old.participant_id and removed_at is null)
begin
  update rooms set decoration_revision = hex(randomblob(16)) where id = old.room_id;
end;

-- 선물 본문과 참여자 이름은 생성 뒤 편집하는 경로가 없다.
create trigger gifts_revision_after_insert
after insert on gifts
when exists (select 1 from participants where id = new.sender_id and removed_at is null)
begin
  update rooms set gift_revision = hex(randomblob(16)) where id = new.room_id;
end;

create trigger gifts_revision_after_delete
after delete on gifts
when exists (select 1 from participants where id = old.sender_id and removed_at is null)
begin
  update rooms set gift_revision = hex(randomblob(16)) where id = old.room_id;
end;

create trigger participants_content_revisions_after_visibility_change
after update of removed_at on participants
when (old.removed_at is null) <> (new.removed_at is null)
begin
  update rooms set decoration_revision = hex(randomblob(16))
   where id = new.room_id and exists (select 1 from decorations where participant_id = new.id);
  update rooms set gift_revision = hex(randomblob(16))
   where id = new.room_id and exists (select 1 from gifts where room_id = new.room_id and sender_id = new.id);
end;
