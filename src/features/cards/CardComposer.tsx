import { type FormEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { CARD_BODY_MAX_LENGTH, normalizeCardBody } from "../../../shared/cards";
import { api, ApiFailure } from "../../lib/api";
import "./card-composer.css";
import { ComposerFooter, useFitToVisualViewport } from "./composer-layout";

const titles = { write: "카드 쓰기", sent: "카드를 보냈어요" };

// 친구 양말에서 여는 카드 쓰기 창. 받는 사람과 여는 시각을 보내기 버튼 바로 위에 두고, 확인 단계 없이 이 화면에서 보낸다(#37).
export function CardComposer({
  roomId,
  recipient,
  onClose,
}: {
  roomId: string;
  recipient: { id: string; name: string };
  onClose: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const hintId = useId();
  const errorId = useId();
  const summaryId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [step, setStep] = useState<keyof typeof titles>("write");
  const [body, setBody] = useState("");
  // 마지막으로 보내려 한 카드. 같은 내용을 다시 보내면(응답을 못 받은 경우) 같은 ID로 보내 한 번만 저장되게 한다.
  const [attempt, setAttempt] = useState<{ cardId: string; body: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<{ text: string; closed?: boolean } | null>(null);

  useFitToVisualViewport(dialog);

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  useLayoutEffect(() => {
    title.current?.focus();
  }, [step]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || failure?.closed) return;
    const normalized = normalizeCardBody(body);
    if (!normalized) {
      setInvalid(true);
      field.current?.focus();
      return;
    }
    const card = attempt?.body === normalized ? attempt : { cardId: randomId(), body: normalized };
    setAttempt(card);
    setSending(true);
    setFailure(null);
    try {
      await api.sendCard(roomId, { ...card, recipientId: recipient.id }, AbortSignal.timeout(15_000));
      setStep("sent");
    } catch (error) {
      setFailure(describeSendFailure(error));
    } finally {
      setSending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="card-composer"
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
        <p className="card-composer__recipient">받는 사람 <strong>{recipient.name}</strong></p>

        {step === "write" && (
          <form noValidate onSubmit={(event) => void send(event)}>
            <label htmlFor={bodyId}>카드 내용</label>
            <textarea
              id={bodyId}
              ref={field}
              name="body"
              required
              rows={5}
              maxLength={CARD_BODY_MAX_LENGTH * 2}
              value={body}
              readOnly={sending}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? `${hintId} ${errorId}` : hintId}
              onChange={(event) => {
                setBody(event.target.value);
                setInvalid(false);
              }}
            />
            <p id={hintId} className="card-composer__hint">{CARD_BODY_MAX_LENGTH}자까지 쓸 수 있어요. 보낸 카드는 고치거나 지울 수 없어요.</p>
            {invalid && <p id={errorId} role="alert">카드 내용을 1~{CARD_BODY_MAX_LENGTH}자로 적어 주세요.</p>}
            <ComposerFooter>
              {failure?.closed ? (
                <p role="alert">{failure.text}</p>
              ) : (
                <>
                  <p id={summaryId} className="card-composer__summary">
                    <strong>{recipient.name}</strong>에게만 보내요. 12월 25일 0시(한국 시간)부터 열 수 있어요.
                  </p>
                  {failure && <p role="alert">{failure.text}</p>}
                </>
              )}
              <div className="card-composer__actions">
                <button type="submit" aria-describedby={failure?.closed ? undefined : summaryId} aria-disabled={sending || failure?.closed || undefined}>
                  {sending ? "보내는 중…" : "카드 보내기"}
                </button>
                <button type="button" className="card-composer__secondary" disabled={sending} onClick={() => dialog.current?.close()}>닫기</button>
              </div>
            </ComposerFooter>
          </form>
        )}

        {step === "sent" && (
          <div className="card-composer__actions">
            <button
              type="button"
              onClick={() => {
                setBody("");
                setAttempt(null);
                setStep("write");
              }}
            >
              한 장 더 쓰기
            </button>
            <button type="button" className="card-composer__secondary" onClick={() => dialog.current?.close()}>거실로</button>
          </div>
        )}
      </div>
    </dialog>
  );
}

// 암호학적 난수는 로컬 LAN HTTP에서도 사용할 수 있다.
function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function describeSendFailure(error: unknown): { text: string; closed?: boolean } {
  if (error instanceof ApiFailure) {
    switch (error.code) {
      case "cards_closed":
        return { text: "카드 보내기는 12월 25일 0시(한국 시간)에 마감됐어요.", closed: true };
      case "recipient_not_found":
        return { text: "받는 사람을 찾을 수 없어요. 거실에서 친구의 양말을 확인해 주세요." };
      case "room_not_found":
        return { text: "이 방의 참여 정보를 확인할 수 없어요. 방에 다시 들어와 주세요." };
      case "invalid_card_body":
        return { text: "카드 내용을 확인하고 다시 보내 주세요." };
    }
  }
  return { text: "보낸 결과를 확인하지 못했어요. ‘카드 보내기’를 다시 누르면 한 번만 보내져요." };
}
