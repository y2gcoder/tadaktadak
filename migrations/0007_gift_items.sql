-- 기존 글 선물과 구형 Worker의 INSERT를 위해 item은 nullable로 둔다.
alter table gifts add column item text check (item in ('cocoa', 'cookie', 'star'));
