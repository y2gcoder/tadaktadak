alter table participants add column winter_2026_returned integer not null default 0 check (winter_2026_returned in (0, 1));
