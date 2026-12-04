import { useId, useRef, useState, type FormEvent } from "react";
import { formatPersonalCodeInput } from "../../../shared/personal-code";
import type { JoinResponse } from "../../../shared/rooms";
import { Field } from "../../components/Field";
import { api } from "../../lib/api";
import { describeFailure, type FailureMessage } from "../../lib/messages";
import { navigate, roomPath } from "../../lib/router";

// 입장 화면의 "개인 코드로 다시 들어가기". 다른 휴대폰이나 브라우저에서 개인 코드 하나만 넣으면 서버가 참여자와 방을 찾아
// 원래 참여자(자기 양말)로 들어간다. 이름도 방 입장 코드도 묻지 않는다.
// 방 화면의 '들어갈 수 없는 방'에도 같은 폼을 둔다(#81: 카카오톡 메뉴로 방 주소를 다른 브라우저에 옮긴 경우). 그때는 onEntered가 같은 방을 바로 연다.
export function ReentryForm({ onEntered }: { onEntered?: (res: JoinResponse) => void } = {}) {
  const id = useId();
  const [personalCode, setPersonalCode] = useState("");
  const [failure, setFailure] = useState<FailureMessage | null>(null);
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFailure(null);
    try {
      const res = await api.reenterRoom({ personalCode });
      if (onEntered) onEntered(res);
      else navigate(roomPath(res.room.id));
    } catch (error) {
      const message = describeFailure(error);
      // 숫자 8자리는 방 입장 코드다. 어느 칸에 넣어야 하는지 알려 준다.
      if (message.field === "personalCode" && /^[0-9]{8}$/.test(personalCode.replace(/-/g, ""))) {
        message.text = "숫자 8자리는 방 입장 코드예요. 새로 들어가려면 위 \"입장 코드로 들어가기\"에 넣어 주세요.";
      }
      setFailure(message);
      setPending(false);
      inputRef.current?.focus();
    }
  }

  return (
    <section id="entry-reenter" className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>개인 코드로 다시 들어가기</h2>
      <p className="hint">
        다른 휴대폰이나 브라우저에서 전에 들어간 방의 내 양말을 찾아요. 처음 들어갈 때 받은 영문·숫자 개인 코드만 있으면 돼요. 코드는 원래 쓰던 브라우저(카카오톡에서 열었다면 카카오톡 안)의 방 화면 ‘내 개인 코드’에서 다시 볼 수 있어요.
      </p>
      <form onSubmit={submit}>
        <Field
          id={`${id}-personal-code`}
          label="내 개인 코드 (영문·숫자 12자리)"
          error={failure?.field === "personalCode" ? failure.text : null}
          ref={inputRef}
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
        {failure && failure.field !== "personalCode" ? (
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
