import { useId, useRef, useState, type FormEvent } from "react";
import { formatPersonalCodeInput } from "../../../shared/personal-code";
import { normalizeRoomCode } from "../../../shared/rooms";
import { Field } from "../../components/Field";
import { api } from "../../lib/api";
import { describeFailure, type FailureMessage } from "../../lib/messages";
import { navigate, roomPath } from "../../lib/router";

// 입장 화면의 "개인 코드로 다시 들어가기". 다른 휴대폰이나 브라우저에서 방 입장 코드와 개인 코드를 함께 넣어
// 원래 참여자(자기 양말)로 들어간다. 이름은 묻지 않는다: 서버가 개인 코드로 참여자를 정한다.
export function ReentryForm() {
  const id = useId();
  const [roomCode, setRoomCode] = useState("");
  const [personalCode, setPersonalCode] = useState("");
  const [failure, setFailure] = useState<FailureMessage | null>(null);
  const [pending, setPending] = useState(false);
  const roomCodeRef = useRef<HTMLInputElement>(null);
  const personalCodeRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFailure(null);
    try {
      const res = await api.reenterRoom({ roomCode, personalCode });
      navigate(roomPath(res.room.id));
    } catch (error) {
      const message = describeFailure(error);
      setFailure(message);
      setPending(false);
      (message.field === "personalCode" ? personalCodeRef : roomCodeRef).current?.focus();
    }
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>개인 코드로 다시 들어가기</h2>
      <p className="hint">다른 휴대폰이나 브라우저에서 전에 들어간 방의 내 양말을 찾아요. 처음 들어갈 때 받은 개인 코드가 필요해요.</p>
      <form onSubmit={submit}>
        <Field
          id={`${id}-room-code`}
          label="방 입장 코드 (숫자 8자리)"
          error={failure?.field === "code" ? failure.text : null}
          ref={roomCodeRef}
          className="code-input"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{8}"
          required
          value={roomCode}
          onChange={(event) => setRoomCode(normalizeRoomCode(event.target.value))}
          placeholder="12345678"
        />
        <Field
          id={`${id}-personal-code`}
          label="내 개인 코드 (영문·숫자 12자리)"
          error={failure?.field === "personalCode" ? failure.text : null}
          ref={personalCodeRef}
          className="code-input personal-code-input"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          required
          value={personalCode}
          onChange={(event) => setPersonalCode(formatPersonalCodeInput(event.target.value))}
          placeholder="XXXX-XXXX-XXXX"
        />
        {failure && failure.field !== "code" && failure.field !== "personalCode" ? (
          <p className="form-error" role="alert">
            {failure.text}
          </p>
        ) : null}
        <button type="submit" disabled={pending}>
          {pending ? "찾는 중…" : "내 양말 찾기"}
        </button>
      </form>
    </section>
  );
}
