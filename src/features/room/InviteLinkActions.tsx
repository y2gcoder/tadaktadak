import { useState } from "react";
import { inviteUrl } from "../../lib/invite-link";
import { CopyButton } from "./CopyCodeButton";

export function InviteLinkActions({ code }: { code: string }) {
  const url = inviteUrl(code);
  const shareData = { title: "타닥타닥", url };
  const canShare = typeof navigator.share === "function" && (navigator.canShare?.(shareData) ?? true);
  const [sharing, setSharing] = useState(false);
  const [failed, setFailed] = useState(false);

  async function shareLink() {
    if (sharing) return;
    setSharing(true);
    setFailed(false);
    try {
      // 공유 메뉴에는 사용자 활성화가 필요하므로 클릭 중에 바로 호출한다.
      await navigator.share(shareData);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    } finally {
      setSharing(false);
    }
  }

  return (
    <div className="invite-link-actions">
      {canShare && (
        <button type="button" aria-disabled={sharing} onClick={() => void shareLink()}>
          초대 링크 공유
        </button>
      )}
      <CopyButton text={url} label="링크 복사" copiedText="초대 링크를 복사했어요." failedText="링크를 복사하지 못했어요." />
      {canShare && <p className="hint invite-link-error" role="status">{failed ? "공유 메뉴를 열지 못했어요. 링크를 복사해 보내 주세요." : ""}</p>}
    </div>
  );
}
