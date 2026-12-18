-- 옷장에서 고른 캐릭터 색(#116). 모자·목도리와 양말에 쓴다. 고르지 않았으면 null이고, 화면이 선반 순서의 기본 색을 쓴다.
-- 값 목록은 shared/hero-colors.ts의 HERO_COLORS 키와 같다.
alter table participants add column color text check (color is null or color in (
  'rose', 'red', 'coral', 'pink', 'berry', 'orange', 'gold', 'mustard', 'lemon', 'lime', 'green', 'pine',
  'mint', 'teal', 'aqua', 'sky', 'blue', 'navy', 'lavender', 'violet', 'plum', 'brown', 'gray', 'charcoal'
));
