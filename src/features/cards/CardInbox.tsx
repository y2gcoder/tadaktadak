import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReceivedCard, ReceivedCardSummary } from "../../../shared/cards";
import type { Participant } from "../../../shared/rooms";
import { api, ApiFailure } from "../../lib/api";
import "./card-composer.css";
import "./card-inbox.css";

type Inbox =
  | { state: "loading" }
  | { state: "locked" }
  | { state: "open"; cards: ReceivedCardSummary[] }
  | { state: "error"; text: string };

type Opened = { cardId: string } & ({ state: "loading" } | { state: "ready"; card: ReceivedCard } | { state: "error"; text: string });

// 내 양말의 받은 카드. 열 수 있는지는 서버가 자기 시각으로 정하고(CARDS_OPEN_AT), 화면은 그 응답만 따른다.
// 본문은 목록에 없고, 받는 사람이 한 장을 열 때 그 카드만 받아 온다.
export function CardInbox({ roomId, participants, onClose }: { roomId: string; participants: Participant[]; onClose: () => void }) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [inbox, setInbox] = useState<Inbox>({ state: "loading" });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setInbox({ state: "loading" });
    setOpened(null);
    setSelectedId(null);
    api
      .cardInbox(roomId, controller.signal)
      .then((response) => setInbox(response.open ? { state: "open", cards: response.cards } : { state: "locked" }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setInbox({ state: "error", text: describeFailure(error) });
      });
  }, [roomId]);

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  useEffect(() => {
    load();
    return () => request.current?.abort();
  }, [load]);

  // 열린 양말에 이미 받은 카드 본문도 참여자 목록이 갱신되면 바로 숨긴다.
  const cards = inbox.state === "open"
    ? inbox.cards.filter((card) => participants.some(({ id }) => id === card.from.id))
    : [];
  const index = Math.max(0, cards.findIndex(({ id }) => id === selectedId));
  const current = cards[index];
  const currentOpened = opened?.cardId === current?.id ? opened : null;

  useLayoutEffect(() => {
    title.current?.focus();
  }, [inbox.state, current?.id, currentOpened?.state === "ready"]);

  function show(next: number) {
    request.current?.abort();
    setSelectedId(cards[next]?.id ?? null);
    setOpened(null);
  }

  function openCard(card: ReceivedCardSummary) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const cardId = card.id;
    setSelectedId(cardId);
    setOpened({ state: "loading", cardId });
    api
      .readCard(roomId, card.id, controller.signal)
      .then((received) => setOpened({ state: "ready", cardId, card: received }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setOpened({ state: "error", cardId, text: describeFailure(error) });
      });
  }

  const heading =
    inbox.state === "loading" ? "내 양말" :
    inbox.state === "locked" ? "아직 잠겨 있어요" :
    inbox.state === "error" ? "카드를 확인하지 못했어요" :
    cards.length === 0 ? "받은 카드가 없어요" :
    `받은 카드 ${index + 1} / ${cards.length}`;

  return (
    <dialog
      ref={dialog}
      className="card-composer card-inbox"
      aria-labelledby={titleId}
      aria-busy={inbox.state === "loading" || currentOpened?.state === "loading" || undefined}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <div className="card-composer__content">
        <h2 id={titleId} ref={title} tabIndex={-1}>{heading}</h2>

        {inbox.state === "loading" && <p role="status">양말 속을 살펴보는 중…</p>}

        {inbox.state === "locked" && (
          <>
            <p className="card-inbox__lock" aria-hidden="true" />
            <p>받은 카드는 12월 25일 0시(한국 시간)부터 한 장씩 열 수 있어요.</p>
          </>
        )}

        {inbox.state === "error" && <p role="alert">{inbox.text}</p>}

        {inbox.state === "open" && cards.length === 0 && <p>아직 이 양말에 들어온 카드가 없어요.</p>}

        {current && (
          <article className="card-inbox__card" aria-label={`${current.from.name}의 카드`}>
            <p className="card-inbox__from">보낸 사람 <strong>{current.from.name}</strong></p>
            {currentOpened?.state === "ready" ? (
              <p className="card-composer__preview card-inbox__body">{currentOpened.card.body}</p>
            ) : (
              <p className="card-inbox__envelope" aria-hidden="true" />
            )}
            {currentOpened?.state === "loading" && <p role="status">카드를 여는 중…</p>}
            {currentOpened?.state === "error" && <p role="alert">{currentOpened.text}</p>}
          </article>
        )}

        <div className="card-composer__actions">
          {current && currentOpened?.state !== "ready" && (
            <button type="button" aria-disabled={currentOpened?.state === "loading" || undefined} onClick={() => {
              if (currentOpened?.state !== "loading") openCard(current);
            }}>
              {currentOpened?.state === "error" ? "다시 열기" : "카드 열기"}
            </button>
          )}
          {current && index + 1 < cards.length && (
            <button
              type="button"
              className={currentOpened?.state === "ready" ? undefined : "card-composer__secondary"}
              onClick={() => show(index + 1)}
            >
              다음 카드
            </button>
          )}
          {current && index > 0 && (
            <button type="button" className="card-composer__secondary" onClick={() => show(index - 1)}>이전 카드</button>
          )}
          {(inbox.state === "locked" || inbox.state === "error") && (
            <button type="button" onClick={load}>다시 확인</button>
          )}
          <button type="button" className="card-composer__secondary" onClick={() => dialog.current?.close()}>거실로</button>
        </div>
      </div>
    </dialog>
  );
}

function describeFailure(error: unknown): string {
  if (error instanceof ApiFailure) {
    switch (error.code) {
      case "room_not_found":
        return "이 방의 참여 정보를 확인할 수 없어요. 방에 다시 들어와 주세요.";
      case "card_not_found":
        return "이 카드를 찾을 수 없어요. 양말을 다시 확인해 주세요.";
      case "cards_locked":
        return "카드는 12월 25일 0시(한국 시간)부터 열 수 있어요.";
    }
  }
  return "잠시 후 다시 시도해 주세요.";
}
