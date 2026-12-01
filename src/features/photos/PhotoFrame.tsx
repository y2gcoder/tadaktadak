import { useEffect, useRef, useState } from "react";
import type { Photo } from "../../../shared/photos";
import type { Participant } from "../../../shared/rooms";
import { PhotoGallery } from "./PhotoGallery";
import { PixelPhoto, usePhotoPixels, type PhotoCache } from "./PixelPhoto";
import "./photos.css";

export function PhotoFrame({
  roomId, photos, me, participants, onChange,
}: {
  roomId: string;
  photos: Photo[];
  me: Participant;
  participants: Participant[];
  onChange: (photos: Photo[]) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const cache = useRef<PhotoCache>(new Map()).current;
  const newestId = photos[0]?.id;
  const newest = usePhotoPixels(roomId, newestId, cache);

  useEffect(() => {
    for (const id of cache.keys()) {
      if (!photos.some((photo) => photo.id === id)) cache.delete(id);
    }
  }, [cache, photos]);

  return (
    <>
      <button ref={trigger} type="button" className="photo-frame" aria-haspopup="dialog" onClick={() => {
        if (newest.failed) newest.retry();
        setOpen(true);
      }}>
        <span className="photo-frame__picture" aria-hidden="true">
          {newest.pixels ? <PixelPhoto pixels={newest.pixels} /> : newestId ? null : "+"}
        </span>
        <span className="winter-room__object-label">액자</span>
      </button>
      {open && (
        <PhotoGallery
          roomId={roomId}
          photos={photos}
          me={me}
          participants={participants}
          cache={cache}
          newest={newest}
          onChange={onChange}
          onClose={() => {
            setOpen(false);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
