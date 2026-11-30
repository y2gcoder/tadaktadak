import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { GIFT_BODY_MAX_LENGTH, normalizeGiftBody } from "../../../shared/gifts";
import { ApiFailure } from "../../lib/api";
import "../cards/card-composer.css";
import "./gifts.css";
import { giftApi } from "./api";

const titles = { write: "선물 남기기", review: "선물 확인", sent: "선물을 놓았어요" };

// 트리 아래 선물에 짧은 글을 담아 남긴다. 카드 쓰기와 같은 쓰기 → 확인 → 완료 흐름이고, 받는 사람 대신 방 전체가 공개 시각에 함께 읽는다.
export function GiftComposer({
  roomId,
  opened,
  onSent,
  onClose,
}: {
  roomId: string;
  // 서버가 마지막으로 알려 준 공개 여부. 안내 문장만 바꾼다.
  opened: boolean;
  onSent: (gift: { id: string; body: string }) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const hintId = useId();
  const errorId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [step, setStep] = useState<keyof typeof titles>("write");
  const [body, setBody] = useState("");
  const [review, setReview] = useState<{ giftId: string; body: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  useLayoutEffect(() => {
    title.current?.focus();
  }, [step]);

  function reviewGift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeGiftBody(body);
    if (!normalized) {
      setInvalid(true);
      field.current?.focus();
      return;
    }
    if (review?.body !== normalized) {
      // 같은 내용을 다시 남기면(응답을 못 받은 경우) 같은 ID로 보내 한 번만 저장되게 한다.
      const giftId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      setReview({ giftId, body: normalized });
    }
    setFailure(null);
    setStep("review");
  }

  async function leave() {
    if (!review || sending) return;
    setSending(true);
    setFailure(null);
    try {
      const { id } = await giftApi.leave(roomId, review, AbortSignal.timeout(15_000));
      onSent({ id, body: review.body });
      setStep("sent");
    } catch (error) {
      setFailure(describeFailure(error));
    } finally {
      setSending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="card-composer gift-composer"
      aria-labelledby={titleId}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      onCancel={(event) => {
        if (sending) event.preventDefault();
      }}
    >
      <div className="card-composer__content">
        <h2 id={titleId} ref={title} tabIndex={-1}>{titles[step]}</h2>

        {step === "write" && (
          <form noValidate onSubmit={reviewGift}>
            <label htmlFor={bodyId}>선물에 담을 글</label>
            <textarea
              id={bodyId}
              ref={field}
              name="body"
              required
              rows={4}
              maxLength={GIFT_BODY_MAX_LENGTH * 2}
              value={body}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? `${hintId} ${errorId}` : hintId}
              onChange={(event) => {
                setBody(event.target.value);
                setInvalid(false);
              }}
            />
            <p id={hintId} className="card-composer__hint">
              {GIFT_BODY_MAX_LENGTH}자까지 쓸 수 있어요. 상자는 바로 트리 아래에 놓이고,{" "}
              {opened ? "이 방의 모두가 바로 글과 보낸 사람 이름을 볼 수 있어요." : "12월 25일 0시(한국 시간)부터 이 방의 모두가 글과 보낸 사람 이름을 볼 수 있어요."}
            </p>
            {invalid && <p id={errorId} role="alert">선물에 담을 글을 1~{GIFT_BODY_MAX_LENGTH}자로 적어 주세요.</p>}
            <div className="card-composer__actions">
              <button type="submit">내용 확인</button>
              <button type="button" className="card-composer__secondary" onClick={() => dialog.current?.close()}>닫기</button>
            </div>
          </form>
        )}

        {step === "review" && review && (
          <>
            <p className="card-composer__preview">{review.body}</p>
            {failure && <p role="alert">{failure}</p>}
            <div className="card-composer__actions">
              <button type="button" aria-disabled={sending || undefined} onClick={() => void leave()}>
                {sending ? "놓는 중…" : "트리 아래에 놓기"}
              </button>
              <button type="button" className="card-composer__secondary" disabled={sending} onClick={() => setStep("write")}>수정</button>
              <button type="button" className="card-composer__secondary" disabled={sending} onClick={() => dialog.current?.close()}>닫기</button>
            </div>
          </>
        )}

        {step === "sent" && (
          <>
            <p>
              트리 아래에 상자가 하나 더 놓였어요.{" "}
              {opened ? "거실의 선물에서 모두 함께 열어 볼 수 있어요." : "12월 25일 0시(한국 시간)부터 모두 함께 열어 볼 수 있어요."}
            </p>
            <div className="card-composer__actions">
              <button type="button" className="card-composer__secondary" onClick={() => {
                setBody("");
                setReview(null);
                setStep("write");
              }}>
                하나 더 남기기
              </button>
              <button type="button" onClick={() => dialog.current?.close()}>거실로</button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

function describeFailure(error: unknown): string {
  if (error instanceof ApiFailure) {
    switch (error.code) {
      case "room_not_found":
        return "이 방의 참여 정보를 확인할 수 없어요. 방에 다시 들어와 주세요.";
      case "invalid_gift_body":
        return "선물에 담을 글을 확인하고 다시 놓아 주세요.";
    }
  }
  return "놓은 결과를 확인하지 못했어요. 다시 누르면 한 번만 놓여요.";
}
