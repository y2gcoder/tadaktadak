import { useEffect, useId, useState } from "react";
import { api, ApiFailure } from "../../lib/api";
import { kakaoInApp } from "../../lib/in-app-browser";
import { CopyCodeButton } from "../room/CopyCodeButton";

type Load = { state: "loading" } | { state: "ready"; code: string } | { state: "unavailable" } | { state: "error" };

// 화면 캡처나 옆 사람 눈에 띄지 않도록 처음에는 가려 두고, 보기를 눌렀을 때만 글자를 보여 준다. 복사는 가린 채로도 된다.
export function PersonalCodeCard({ roomId, welcomeDescriptionId }: { roomId: string; welcomeDescriptionId?: string }) {
  const id = useId();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [shown, setShown] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [inApp] = useState(kakaoInApp);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ state: "loading" });
    api
      .personalCode(roomId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setLoad({ state: "ready", code: res.personalCode });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad(error instanceof ApiFailure && error.code === "personal_code_unavailable" ? { state: "unavailable" } : { state: "error" });
      });
    return () => controller.abort();
  }, [roomId, attempt]);

  return (
    <div className="personal-code">
      {welcomeDescriptionId ? (
        <p id={welcomeDescriptionId}>
          다른 휴대폰이나 브라우저에서도 내 양말을 찾으려면 개인 코드를 나만 보는 곳에 저장해 두세요.
        </p>
      ) : (
        <p className="hint">
          나만 쓰는 영문·숫자 코드예요. 함께 나누는 숫자 8자리 방 입장 코드와 달리 다른 사람에게 보내지 마세요. 다른 휴대폰이나
          브라우저에서는 처음 화면의 "개인 코드로 다시 들어가기"에 이 코드만 넣으면 돼요. 방 입장 코드가 바뀌어도 쓸 수 있어요.
        </p>
      )}
      {inApp ? (
        <p className="hint">
          Safari나 Chrome에서 이어 쓰려면 개인 코드를 복사한 뒤 카카오톡 메뉴로 이 방을 그 브라우저에서 열고, 나오는 칸에 붙여넣으세요.
        </p>
      ) : null}
      {load.state === "loading" ? <p role="status">개인 코드를 불러오는 중…</p> : null}
      {load.state === "unavailable" ? (
        <p>이 브라우저에서는 개인 코드를 볼 수 없어요. 처음 코드를 받은 브라우저에서 확인해 주세요.</p>
      ) : null}
      {load.state === "error" ? (
        <p role="alert">
          개인 코드를 불러오지 못했어요.{" "}
          <button type="button" className="link-button" onClick={() => setAttempt((n) => n + 1)}>
            다시 시도
          </button>
        </p>
      ) : null}
      {load.state === "ready" ? (
        <div className="code-row">
          <p className="personal-code-value" id={`${id}-value`}>
            {shown ? (
              load.code
            ) : (
              <>
                <span aria-hidden="true">••••-••••-••••</span>
                <span className="visually-hidden">가려 둔 개인 코드</span>
              </>
            )}
          </p>
          <button type="button" className="secondary-button" aria-controls={`${id}-value`} onClick={() => setShown((v) => !v)}>
            {shown ? "가리기" : "보기"}
          </button>
          <CopyCodeButton
            code={load.code}
            label="개인 코드 복사"
            copiedText={welcomeDescriptionId ? "복사했어요. 나만 보는 곳에 붙여넣어 두세요." : "개인 코드를 복사했어요."}
            failedText={welcomeDescriptionId ? "복사하지 못했어요. ‘보기’를 눌러 직접 복사해 주세요." : undefined}
            clearAfterMs={welcomeDescriptionId ? null : undefined}
          />
        </div>
      ) : null}
    </div>
  );
}
