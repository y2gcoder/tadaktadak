import { useId, useLayoutEffect, useRef, useState } from "react";
import type { GiftsResponse } from "../../../shared/gifts";
import type { Participant } from "../../../shared/rooms";
import { GiftBox } from "./GiftBox";
import { GiftItemArt, GIFT_ITEM_NAMES } from "./GiftItemArt";
import "../cards/card-composer.css";
import "../cards/card-inbox.css";

// 공개된 선물을 남긴 순서대로 하나씩 본다. 목록은 거실이 다시 읽는 선물 응답을 그대로 쓰고, 공개 여부는 서버가 정한다.
export function GiftShelf({
  gifts,
  participants,
  onRefresh,
  onClose,
}: {
  gifts: GiftsResponse | null;
  participants: readonly Participant[];
  onRefresh: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [unwrappedIds, setUnwrappedIds] = useState<ReadonlySet<string>>(() => new Set());

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  // 열린 뒤 내보낸 참여자의 선물은 참여자 목록이 갱신되는 즉시 숨긴다(서버는 다음 조회부터 빼고 준다).
  const available = gifts?.open
    ? gifts.gifts.filter((gift) => participants.some(({ id }) => id === gift.from.id))
    : [];
  const index = Math.max(0, available.findIndex(({ id }) => id === selectedId));
  const current = available[index];
  const unwrapped = current && unwrappedIds.has(current.id) ? current : null;
  const wrappedId = gifts?.open ? current?.id : gifts?.gifts[0]?.id;

  useLayoutEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
    title.current?.focus({ preventScroll: true });
  }, [gifts?.open, current?.id, unwrapped?.id]);

  const heading =
    !gifts ? "트리 아래 선물" :
    !gifts.open ? "아직 포장돼 있어요" :
    available.length === 0 ? "남긴 선물이 없어요" :
    `선물 ${index + 1} / ${available.length}`;

  return (
    <dialog
      ref={dialog}
      className="card-composer card-inbox gift-shelf"
      aria-labelledby={titleId}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <div className="card-composer__content">
        <h2 id={titleId} ref={title} tabIndex={-1}>{heading}</h2>

        {!gifts && <p role="status">선물을 살펴보는 중…</p>}
        {wrappedId && !unwrapped && <GiftBox giftId={wrappedId} className="gift-shelf__box" />}
        {gifts && !gifts.open && (
          <p>선물은 12월 25일 0시(한국 시간)부터 이 방의 모두가 함께 열어 볼 수 있어요.</p>
        )}

        {unwrapped && (
          <article className="card-inbox__card">
            {unwrapped.item && (
              <div className="gift-shelf__item">
                <GiftItemArt item={unwrapped.item} />
                <h3>{GIFT_ITEM_NAMES[unwrapped.item]}</h3>
              </div>
            )}
            <p className="card-inbox__from">보낸 사람 <strong>{unwrapped.from.name}</strong></p>
            {unwrapped.body && <p className="card-composer__preview card-inbox__body">{unwrapped.body}</p>}
          </article>
        )}

        <div className="card-composer__actions gift-shelf__actions">
          {current && !unwrapped && (
            <button type="button" onClick={() => {
              setSelectedId(current.id);
              setUnwrappedIds((ids) => new Set(ids).add(current.id));
            }}>선물 열기</button>
          )}
          {current && index + 1 < available.length && (
            <button
              type="button"
              className={unwrapped ? undefined : "card-composer__secondary"}
              onClick={() => setSelectedId(available[index + 1]!.id)}
            >다음 선물</button>
          )}
          {current && index > 0 && (
            <button type="button" className="card-composer__secondary" onClick={() => setSelectedId(available[index - 1]!.id)}>
              이전 선물
            </button>
          )}
          {gifts && !gifts.open && <button type="button" onClick={onRefresh}>다시 확인</button>}
          <button type="button" className="card-composer__secondary" onClick={() => dialog.current?.close()}>거실로</button>
        </div>
      </div>
    </dialog>
  );
}
