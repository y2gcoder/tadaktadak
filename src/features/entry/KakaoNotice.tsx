import { isRoomCode } from "../../../shared/rooms";
import { inviteUrl } from "../../lib/invite-link";
import type { KakaoInApp } from "../../lib/in-app-browser";
import { CopyButton } from "../room/CopyCodeButton";

// 카카오톡 인앱 브라우저로 입장 화면을 열었을 때, 들어가기 전에 Safari·Chrome으로 옮기도록 권하는 안내(#81).
// 막지 않는다. 그대로 들어가도 되고, 그 경우 개인 코드를 저장하라고만 알려 준다.
// 메뉴로 옮기면 초대 링크의 코드가 이미 주소에서 지워져 있어(invite-link.ts) 채워지지 않을 수 있으므로, 코드가 담긴 링크를 복사하는 버튼을 먼저 둔다.
export function KakaoNotice({ inApp, code }: { inApp: NonNullable<KakaoInApp>; code: string }) {
  const hasCode = isRoomCode(code);
  // 펼치기 전에는 320×568에서도 아래 입장 코드 입력란이 첫 화면에 보이도록 제목·한 줄·복사 버튼·펼침 줄만 둔다. 긴 설명은 details 안에 둔다.
  return (
    <div className="kakao-notice">
      <p className="kakao-notice__title">카카오톡 안에서 열었어요</p>
      <p className="hint">Safari나 Chrome에서 열면 다음에 찾기 쉬워요. 여기서 들어가도 돼요.</p>
      <div className="kakao-notice__copy">
        <CopyButton
          text={hasCode ? inviteUrl(code) : new URL("/", location.origin).href}
          label={hasCode ? "초대 링크 복사" : "주소 복사"}
          copiedText="복사했어요. 주소창에 붙여넣어 주세요."
          failedText="복사하지 못했어요. 옮기는 방법을 봐 주세요."
          clearAfterMs={null}
        />
      </div>
      <details className="kakao-notice__menu">
        <summary>옮기는 방법</summary>
        <p className="hint">
          복사한 링크를 Safari나 Chrome 주소창에 붙여넣어 열면 입장 코드가 채워져요. 카카오톡 안에서 들어간 방은 다른 곳에서 열 때 개인
          코드가 있어야 내 양말을 찾을 수 있어요.
        </p>
        <ul>
          {inApp.platform !== "android" ? <li>iPhone: 화면 아래 공유 버튼을 누르고 Safari나 Chrome을 고르세요.</li> : null}
          {inApp.platform !== "ios" ? <li>Android: 더보기(⋮) 메뉴에서 ‘다른 브라우저로 열기’를 고르세요.</li> : null}
        </ul>
        <p className="hint">
          메뉴 이름과 위치는 카카오톡 버전마다 다를 수 있어요. 메뉴로 옮긴 뒤 입장 코드가 비어 있으면 대화방에서 받은 숫자 8자리를 넣어 주세요.
          여기서 그대로 들어가면 환영창의 개인 코드를 꼭 저장해 두세요.
        </p>
      </details>
    </div>
  );
}
