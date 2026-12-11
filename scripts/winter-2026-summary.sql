with season as (
  select '2026-11-30T15:00:00.000Z' as starts_at,
         '2026-12-24T15:00:00.000Z' as opens_at
),
season_rooms as (
  select r.id, s.opens_at
    from rooms r cross join season s
   where r.created_at >= s.starts_at and r.created_at < s.opens_at
),
room_counts as (
  select r.id,
         count(p.id) as friend_count
    from season_rooms r
    left join participants p on p.room_id = r.id and p.role = 'member' and p.joined_at < r.opens_at
   group by r.id
),
surviving_shared_decoration_rooms as (
  select r.id
    from season_rooms r
    join decorations d on d.room_id = r.id and d.created_at < r.opens_at
   group by r.id
  having count(distinct d.participant_id) >= 2
)
select count(*) as rooms_created,
       count(*) filter (where friend_count >= 1) as rooms_with_friends,
       1.0 * count(*) filter (where friend_count >= 1) / nullif(count(*), 0) as rooms_with_friends_rate,
       coalesce(sum(friend_count), 0) as friend_memberships,
       (select count(*) from surviving_shared_decoration_rooms) as rooms_with_surviving_pre_reveal_shared_decorations
  from room_counts;
