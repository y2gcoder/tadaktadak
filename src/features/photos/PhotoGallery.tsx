import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { PHOTO_LIMIT, type Photo, type PixelImage } from "../../../shared/photos";
import type { Participant } from "../../../shared/rooms";
import { randomUuid } from "../../../shared/uuid";
import { ApiFailure } from "../../lib/api";
import { RoomPanel } from "../room/RoomMenu";
import { writePhoto } from "./api";
import { PixelPhoto, usePhotoPixels, type PhotoCache } from "./PixelPhoto";
import { PHOTO_FILE_MB, PhotoSizeError, pixelatePhoto, type PhotoVersions } from "./pixels";

type Draft = PhotoVersions & { id: string };

function GalleryPicture({ image, label }: { image: PixelImage; label: string }) {
  return (
    <div className="photo-gallery__picture" style={{ "--photo-ratio": image.width / image.height } as CSSProperties}>
      <PixelPhoto image={image} label={label} />
    </div>
  );
}

export function PhotoGallery({
  roomId, photos, me, participants, thumbnails, details, onChange, onClose,
}: {
  roomId: string;
  photos: Photo[];
  me: Participant;
  participants: Participant[];
  thumbnails: PhotoCache;
  details: PhotoCache;
  onChange: (photos: Photo[]) => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [confirmId, setConfirmId] = useState<string>();
  const [converting, setConverting] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const cancelRemove = useRef<HTMLButtonElement>(null);
  const sourceHint = useId();
  const selection = Math.max(0, photos.findIndex(({ id }) => id === selectedId));
  const photo = photos[selection];
  const current = usePhotoPixels(roomId, draft ? undefined : photo?.id, details, "detail");
  const author = participants.find(({ id }) => id === photo?.authorId);
  const full = photos.length >= PHOTO_LIMIT;
  const cannotPublish = full && !photos.some(({ id }) => id === draft?.id);
  const canRemove = photo && (me.role === "owner" || me.id === photo.authorId);
  const confirming = canRemove && confirmId === photo.id;

  // A friend may remove the selected photo while this gallery is open.
  useEffect(() => {
    if (selectedId && !photos.some(({ id }) => id === selectedId)) setSelectedId(undefined);
    if (confirmId && !photos.some(({ id }) => id === confirmId)) {
      setConfirmId(undefined);
      title.current?.focus();
    }
  }, [photos, selectedId, confirmId]);

  useLayoutEffect(() => {
    if (draft) previewTitle.current?.focus();
  }, [draft]);

  useLayoutEffect(() => {
    if (confirming) cancelRemove.current?.focus();
  }, [confirming]);

  function browse(step: number) {
    const next = (selection + step + photos.length) % photos.length;
    setSelectedId(photos[next]?.id);
    setConfirmId(undefined);
    setError("");
    setNotice("");
  }

  async function choose(file: File) {
    setDraft(undefined);
    setConfirmId(undefined);
    setNotice("");
    setError("");
    setConverting(true);
    try {
      setDraft({ id: randomUuid(), ...await pixelatePhoto(file) });
    } catch (error) {
      if (error instanceof PhotoSizeError) {
        setError(`사진이 너무 커요. ${PHOTO_FILE_MB}MB 및 3,200만 픽셀 이하 사진을 골라 주세요.`);
      } else if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
        setError("여기서는 이 HEIC 사진을 열 수 없어요. JPEG나 PNG로 바꿔 다시 골라 주세요.");
      } else {
        setError("이 파일을 사진으로 열 수 없어요. JPEG나 PNG 사진을 골라 주세요.");
      }
    } finally {
      setConverting(false);
    }
  }

  async function publish(photo: Draft) {
    setError("");
    setWorking(true);
    try {
      const { photos } = await writePhoto(roomId, photo.id, photo);
      if (photos.some(({ id }) => id === photo.id)) {
        thumbnails.set(photo.id, photo.thumbnail);
        details.set(photo.id, photo.detail);
      }
      onChange(photos);
      setDraft(undefined);
      setSelectedId(photo.id);
      setNotice("사진을 걸었어요.");
      title.current?.focus();
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "photo_limit") {
        setError("이미 사진 6장이 걸려 있어요. 사진 한 장을 내리면 새 사진을 걸 수 있어요.");
      } else if (error instanceof ApiFailure && error.code === "photo_conflict") {
        setError("이 사진을 걸 수 없어요. 다시 골라 주세요.");
      } else {
        // Keep both the draft and its ID in case the save succeeded and only the response was lost.
        setError("사진을 걸었는지 확인하지 못했어요. ‘액자에 걸기’를 다시 눌러 주세요.");
      }
    } finally {
      setWorking(false);
    }
  }

  async function remove(id: string) {
    setError("");
    setNotice("");
    setWorking(true);
    try {
      const { photos } = await writePhoto(roomId, id);
      thumbnails.delete(id);
      details.delete(id);
      onChange(photos);
      setSelectedId(undefined);
      setConfirmId(undefined);
      setNotice("사진을 내렸어요.");
      title.current?.focus();
    } catch {
      setError("사진을 내렸는지 확인하지 못했어요. 다시 시도해 주세요.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <RoomPanel kind="photos" title="사진 액자" titleRef={title} onClose={onClose}>
      <input
        ref={input}
        type="file"
        aria-label="사진 파일"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void choose(file);
        }}
      />
      {draft ? (
        <>
          <h3 className="photo-gallery__preview-title" ref={previewTitle} tabIndex={-1}>픽셀 미리보기</h3>
          <GalleryPicture image={draft.detail} label="걸기 전 픽셀 사진" />
          <p id={sourceHint} className="hint">원본은 이 기기에 남아요. 액자에 걸면 방 친구들이 픽셀 사진을 볼 수 있어요.</p>
          {cannotPublish && <p className="hint">이미 6장이 걸려 있어요. 사진 한 장을 내리면 새 사진을 걸 수 있어요.</p>}
          <div className="photo-gallery__actions">
            <button className="secondary-button" type="button" disabled={working} onClick={() => {
              setDraft(undefined);
              setError("");
              title.current?.focus();
            }}>미리보기 닫기</button>
            <button className="primary-button" type="button" disabled={cannotPublish || working} aria-describedby={sourceHint} onClick={() => void publish(draft)}>
              {working ? "거는 중…" : "액자에 걸기"}
            </button>
          </div>
        </>
      ) : (
        <>
          {photo ? (
            <>
              {current.image
                ? <GalleryPicture image={current.image} label={author ? `${author.name} 님이 건 픽셀 사진` : "액자에 걸린 픽셀 사진"} />
                : <div className="photo-gallery__loading">
                    {current.failed
                      ? <button type="button" className="secondary-button" onClick={current.retry}>사진 다시 불러오기</button>
                      : <p className="hint" role="status">사진을 불러오는 중…</p>}
                  </div>}
              {photos.length > 1 && (
                <div className="photo-gallery__pager">
                  <button className="secondary-button" type="button" disabled={working} onClick={() => browse(-1)}>이전 사진</button>
                  <p className="hint" role="status">{selection + 1} / {photos.length}</p>
                  <button className="secondary-button" type="button" disabled={working} onClick={() => browse(1)}>다음 사진</button>
                </div>
              )}
              <div className="photo-gallery__credit">
                <p className="hint">{author && `${author.name} 님이 걸었어요.`}</p>
                {canRemove && !confirming && (
                  <button className="secondary-button" type="button" disabled={working || converting} onClick={() => {
                    setError("");
                    setNotice("");
                    setConfirmId(photo.id);
                  }}>사진 내리기</button>
                )}
              </div>
            </>
          ) : <p>아직 걸린 사진이 없어요.</p>}
          {confirming ? (
            <>
              <p>이 사진을 내릴까요?</p>
              <div className="photo-gallery__actions">
                <button ref={cancelRemove} className="secondary-button" type="button" disabled={working} onClick={() => {
                  setConfirmId(undefined);
                  setError("");
                  title.current?.focus();
                }}>취소</button>
                <button className="primary-button" type="button" disabled={working} onClick={() => void remove(photo.id)}>
                  {working ? "내리는 중…" : "내리기"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="hint">{full ? "6장이 모두 걸려 있어요. 사진 한 장을 내리면 새 사진을 걸 수 있어요." : `사진은 ${PHOTO_LIMIT}장까지 걸 수 있어요.`}</p>
              <button className="primary-button" type="button" disabled={working || full || converting} onClick={() => input.current?.click()}>
                {converting ? "미리보기를 만드는 중…" : "사진 고르기"}
              </button>
            </>
          )}
        </>
      )}
      {error && <p className="photo-gallery__error" role="alert">{error}</p>}
      <p className="hint" role="status" hidden={!notice}>{notice}</p>
    </RoomPanel>
  );
}
