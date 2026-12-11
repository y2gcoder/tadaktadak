with season as (
  select '2026-11-30T15:00:00.000Z' as starts_at,
         '2026-12-24T15:00:00.000Z' as opens_at,
         observed_from
    from winter_2026_metrics
),
room_counts as (
  select r.id, r.created_at >= s.observed_from as observed_from_creation,
         count(case when p.role = 'member' then 1 end) as friend_count,
         sum(p.winter_2026_decorated) as decorator_count,
         count(case when p.removed_at is null or p.removed_at > s.opens_at then 1 end) as eligible_count,
         sum(case when p.removed_at is null or p.removed_at > s.opens_at then p.winter_2026_returned else 0 end) as return_count
    from season s
    join rooms r on r.created_at >= s.starts_at and r.created_at < s.opens_at
    join participants p on p.room_id = r.id and p.joined_at < s.opens_at
   group by r.id
)
select (select observed_from from season) as observed_from_utc,
       count(*) as rooms_created,
       coalesce(sum(friend_count), 0) as friend_memberships,
       count(case when friend_count >= 1 then 1 end) as rooms_with_friends,
       count(case when decorator_count >= 2 then 1 end) as rooms_decorated_together,
       count(case when observed_from_creation and friend_count >= 1 then 1 end) as observed_rooms_with_friends,
       count(case when observed_from_creation and decorator_count >= 2 then 1 end) as observed_rooms_decorated_together,
       coalesce(sum(eligible_count), 0) as eligible_memberships,
       coalesce(sum(return_count), 0) as returned_memberships
  from room_counts;
