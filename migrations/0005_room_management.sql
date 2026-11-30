-- 내보낸 참여자의 장식과 카드는 보관하되 방에서 보이지 않게 한다.
alter table participants add column removed_at text;

-- 이 방의 연결만 끊는다. 브라우저 세션과 다른 방의 연결은 그대로 둔다.
create trigger participants_revoke_sessions
after update of removed_at on participants
when old.removed_at is null and new.removed_at is not null
begin
  delete from participant_sessions where room_id = new.room_id and participant_id = new.id;
end;

-- 이미 공유된 입장 코드가 이후 어느 방에서도 다시 열리지 않게 한다.
create table retired_room_codes (code text primary key not null);

create trigger rooms_reject_retired_code
after insert on rooms
when exists (select 1 from retired_room_codes where code = new.code)
begin
  select raise(abort, 'rooms.code is retired');
end;

create trigger rooms_retire_old_code
after update of code on rooms
when old.code <> new.code
begin
  select raise(abort, 'rooms.code is retired') where exists (select 1 from retired_room_codes where code = new.code);
  insert into retired_room_codes (code) values (old.code);
end;
