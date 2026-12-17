import { useEffect, useRef } from "react";
import type { Photo } from "../../../shared/photos";
import type { Participant } from "../../../shared/rooms";
import { PhotoGallery } from "./PhotoGallery";
import { PixelPhoto, usePhotoPixels, type PhotoCache } from "./PixelPhoto";
import "./photos.css";

export function PhotoFrame({
  roomId, photos, me, participants, opening, onChange, onClose,
}: {
  roomId: string;
  photos: Photo[];
  me: Participant;
  participants: Participant[];
  // 거실에서 캐릭터가 액자 앞에서 살펴보기를 누르면 열린다(#111). 열 때마다 새 번호라 사진 창을 새로 그린다(useOpening).
  opening: number | null;
  onChange: (photos: Photo[]) => void;
  onClose: () => void;
}) {
  const thumbnails = useRef<PhotoCache>(new Map()).current;
  const details = useRef<PhotoCache>(new Map()).current;
  const newestId = photos[0]?.id;
  const newest = usePhotoPixels(roomId, newestId, thumbnails, "thumbnail");

  useEffect(() => {
    for (const cache of [thumbnails, details]) {
      for (const id of cache.keys()) {
        if (!photos.some((photo) => photo.id === id)) cache.delete(id);
      }
    }
  }, [thumbnails, details, photos]);

  // 열 때 한 번만 실패한 액자 사진을 다시 받는다.
  useEffect(() => {
    if (opening !== null && newest.failed) newest.retry();
  }, [opening]);

  return (
    <>
      <span className="photo-frame" aria-hidden="true">
        <span className="photo-frame__picture">
          {newest.image ? <PixelPhoto image={newest.image} /> : newestId ? null : "+"}
        </span>
      </span>
      {opening !== null && (
        <PhotoGallery
          key={opening}
          roomId={roomId}
          photos={photos}
          me={me}
          participants={participants}
          thumbnails={thumbnails}
          details={details}
          onChange={onChange}
          onClose={onClose}
        />
      )}
    </>
  );
}
