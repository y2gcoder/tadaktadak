import { isRoomCode } from "../../../shared/rooms";
import { inviteUrl } from "../../lib/invite-link";
import type { KakaoInApp } from "../../lib/in-app-browser";
import { CopyButton } from "../room/CopyCodeButton";

// 카카오톡 인앱 브라우저로 입장 화면을 열었을 때, 들어가기 전에 Safari·Chrome으로 옮기도록 권하는 안내(#81).
// 막지 않는다. 그대로 들어가도 되고, 그 경우 개인 코드를 저장하라고만 알려 준다.
// 메뉴로 옮기면 초대 링크의 코드가 이미 주소에서 지워져 있어(invite-link.ts) 채워지지 않을 수 있으므로, 코드가 담긴 링크를 복사하는 버튼을 먼저 둔다.
export function KakaoNotice({ inApp, code }: { inApp: NonNullable<KakaoInApp>; code: string }) {
  const hasCode = isRoomCode(code);
  return (
    <div className="kakao-notice">
      <p className="kakao-notice__title">카카오톡 안에서 열었어요</p>
      <p className="hint">
        처음 들어가기 전이라면 Safari나 Chrome에서 열어 주세요. 카카오톡 안에서 들어간 방은 다른 곳에서 열 때 개인 코드가 있어야
        내 양말을 찾을 수 있어요.
      </p>
      <div className="kakao-notice__copy">
        <CopyButton
          text={hasCode ? inviteUrl(code) : new URL("/", location.origin).href}
          label={hasCode ? "초대 링크 복사" : "주소 복사"}
          copiedText="복사했어요. Safari나 Chrome 주소창에 붙여넣어 열어 주세요."
          failedText="복사하지 못했어요. 아래 메뉴로 옮겨 주세요."
          clearAfterMs={null}
        />
      </div>
      <details className="kakao-notice__menu">
        <summary>카카오톡 메뉴로 옮기기</summary>
        <ul>
          {inApp.platform !== "android" ? <li>iPhone: 화면 아래 공유 버튼을 누르고 Safari나 Chrome을 고르세요.</li> : null}
          {inApp.platform !== "ios" ? <li>Android: 더보기(⋮) 메뉴에서 ‘다른 브라우저로 열기’를 고르세요.</li> : null}
        </ul>
        <p className="hint">
          메뉴 이름과 위치는 카카오톡 버전마다 다를 수 있어요. 옮긴 뒤 입장 코드가 비어 있으면 대화방에서 받은 숫자 8자리를 넣어 주세요.
        </p>
      </details>
      <p className="hint">여기서 그대로 들어가도 돼요. 들어간 뒤 환영창의 개인 코드를 꼭 저장해 두세요.</p>
    </div>
  );
}
