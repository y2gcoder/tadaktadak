alter table participants add column winter_2026_decorated integer not null default 0 check (winter_2026_decorated in (0, 1));
alter table participants add column winter_2026_returned integer not null default 0 check (winter_2026_returned in (0, 1));

create table winter_2026_metrics (observed_from text not null);
insert into winter_2026_metrics (observed_from) values (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

update participants set winter_2026_decorated = 1
 where id in (
   select d.participant_id
     from decorations d
     join rooms r on r.id = d.room_id
    where r.created_at >= '2026-11-30T15:00:00.000Z'
      and r.created_at < '2026-12-24T15:00:00.000Z'
      and d.created_at >= '2026-11-30T15:00:00.000Z'
      and d.created_at < '2026-12-24T15:00:00.000Z'
 );

create trigger decorations_winter_2026_after_insert
after insert on decorations
when strftime('%Y-%m-%dT%H:%M:%fZ', 'now') >= '2026-11-30T15:00:00.000Z'
 and strftime('%Y-%m-%dT%H:%M:%fZ', 'now') < '2026-12-24T15:00:00.000Z'
begin
  update participants set winter_2026_decorated = 1
   where id = new.participant_id and room_id = new.room_id and winter_2026_decorated = 0
     and exists (
       select 1 from rooms where id = new.room_id
         and created_at >= '2026-11-30T15:00:00.000Z'
         and created_at < '2026-12-24T15:00:00.000Z'
     );
end;
