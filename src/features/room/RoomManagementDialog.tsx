import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Participant, RoomState } from "../../../shared/rooms";
import { api, ApiFailure } from "../../lib/api";
import { describeFailure } from "../../lib/messages";
import "./room-management.css";

export type ManagementAction = { type: "rotate"; code: string } | { type: "remove"; participant: Participant };

const CODE_CHANGED = "입장 코드가 이미 바뀌었어요. 방의 새 코드를 확인해 주세요.";
const PARTICIPANT_GONE = "이미 방에 없는 참여자예요.";

export function RoomManagementDialog({ state, action, onClose, onComplete }: {
  state: RoomState;
  action: ManagementAction;
  onClose: () => void;
  onComplete: (room: RoomState) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const inFlight = useRef<AbortController | null>(null);
  // 처리가 끝나 닫은 경우. 이때는 onComplete가 초점을 정하므로 닫힘 이벤트에서 onClose(취소)를 부르지 않는다.
  const completed = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { room, participants } = state;
  const rotate = action.type === "rotate";
  const stale = rotate
    ? (action.code !== room.code ? CODE_CHANGED : "")
    : (participants.some(({ id }) => id === action.participant.id) ? "" : PARTICIPANT_GONE);

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => {
      inFlight.current?.abort();
      panel?.close();
    };
  }, []);

  async function confirm() {
    if (inFlight.current || stale) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    setPending(true);
    setError("");
    try {
      const next = rotate
        ? await api.rotateRoomCode(room.id, action.code, controller.signal)
        : await api.removeParticipant(room.id, action.participant.id, controller.signal);
      completed.current = true;
      dialog.current?.close();
      onComplete(next);
    } catch (failure) {
      if (!dialog.current?.open) return;
      if (controller.signal.aborted) {
        setError("서버 응답을 받지 못했어요. 방의 상태를 확인한 뒤 다시 시도해 주세요.");
      } else if (failure instanceof ApiFailure && failure.code === "room_code_changed") {
        setError(CODE_CHANGED);
      } else if (failure instanceof ApiFailure && failure.code === "participant_not_found") {
        setError(PARTICIPANT_GONE);
      } else {
        setError(describeFailure(failure).text);
      }
    } finally {
      window.clearTimeout(timeout);
      inFlight.current = null;
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="room-management-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => { if (inFlight.current) event.preventDefault(); }}
      onClose={(event) => { if (!event.currentTarget.open && !completed.current) onClose(); }}
    >
      <form onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
        <h2 id={titleId}>{rotate ? "입장 코드를 바꿀까요?" : `${action.participant.name} 님을 내보낼까요?`}</h2>
        <p id={descriptionId}>
          {rotate
            ? "이전 코드로는 들어올 수 없어요. 초대할 사람에게 새 코드를 보내 주세요."
            : "이 참여자는 모든 기기에서 이 방의 연결을 잃어요. 양말과 남긴 장식, 카드는 방에서 숨겨져요."}
        </p>
        {pending && <p role="status">처리 중이에요…</p>}
        {(stale || error) && <p role="alert" className="form-error">{stale || error}</p>}
        <div className="room-management-dialog__actions">
          <button type="button" className="secondary-button" autoFocus disabled={pending} onClick={() => dialog.current?.close()}>
            취소
          </button>
          <button type="submit" aria-disabled={pending || Boolean(stale) || undefined}>
            {rotate ? "코드 바꾸기" : "내보내기"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
