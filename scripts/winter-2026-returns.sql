with season as (
  select '2026-11-30T15:00:00.000Z' as starts_at,
         '2026-12-24T15:00:00.000Z' as opens_at
)
select count(*) as eligible_memberships,
       count(*) filter (where p.winter_2026_returned = 1) as returned_memberships,
       1.0 * count(*) filter (where p.winter_2026_returned = 1) / nullif(count(*), 0) as membership_return_rate
  from season s
  join rooms r on r.created_at >= s.starts_at and r.created_at < s.opens_at
  join participants p on p.room_id = r.id and p.joined_at < s.opens_at
 where p.removed_at is null or p.removed_at > s.opens_at;
