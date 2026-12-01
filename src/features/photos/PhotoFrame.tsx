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

  return (
    <>
      <button ref={trigger} type="button" className="photo-frame" aria-haspopup="dialog" onClick={() => {
        if (newest.failed) newest.retry();
        setOpen(true);
      }}>
        <span className="photo-frame__picture" aria-hidden="true">
          {newest.image ? <PixelPhoto image={newest.image} /> : newestId ? null : "+"}
        </span>
        <span className="winter-room__object-label">액자</span>
      </button>
      {open && (
        <PhotoGallery
          roomId={roomId}
          photos={photos}
          me={me}
          participants={participants}
          thumbnails={thumbnails}
          details={details}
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
