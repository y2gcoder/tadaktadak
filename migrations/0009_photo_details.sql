-- Keep the thumbnail table and its active indexes small for room polls and v1 clients.
-- Detail is the four-byte v2 dimensions followed by up to 256 × 256 palette indexes.
create table photo_details (
  photo_sequence integer primary key references photos (sequence) on delete cascade,
  pixels blob not null check (typeof(pixels) = 'blob' and length(pixels) between 5 and 65540)
);

-- Covers both explicit removal and participants_hide_photos. Keep the parent ID retired.
create trigger photos_clear_detail
after update of pixels on photos
when old.pixels is not null and new.pixels is null
begin
  delete from photo_details where photo_sequence = new.sequence;
end;
