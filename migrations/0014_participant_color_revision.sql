-- 옷장 색 저장 순번(#116). 같은 참여자가 여러 기기에서 색을 저장해도 화면이 늦게 온 응답·옛 다시 읽기로 되돌아가지 않게,
-- 색을 저장할 때마다 1씩 올리고 방 상태에 함께 싣는다. 기존 참여자는 0에서 시작한다.
alter table participants add column color_revision integer not null default 0;
