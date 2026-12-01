import { useEffect, useRef, useState } from "react";

type Result = "copied" | "failed" | null;
export function CopyCodeButton({
  code,
  label = "코드 복사",
  copiedText = "입장 코드를 복사했어요.",
  failedText = "복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요.",
  clearAfterMs,
}: {
  code: string;
  label?: string;
  copiedText?: string;
  failedText?: string;
  clearAfterMs?: number | null;
}) {
  return <CopyButton text={code} label={label} copiedText={copiedText} failedText={failedText} clearAfterMs={clearAfterMs} />;
}

// 결과는 버튼 밖의 role="status"에 써서 보이는 문구와 낭독 문구를 같게 한다.
export function CopyButton({ text, label, copiedText, failedText, clearAfterMs = 2500 }: {
  text: string;
  label: string;
  copiedText: string;
  failedText: string;
  clearAfterMs?: number | null;
}) {
  const [result, setResult] = useState<Result>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(button: HTMLButtonElement) {
    clearTimeout(timer.current);
    const ok = await writeClipboard(text, button);
    if (!button.isConnected) return;
    setResult(ok ? "copied" : "failed");
    if (clearAfterMs !== null) timer.current = setTimeout(() => setResult(null), clearAfterMs);
  }

  return (
    <>
      <button type="button" className="copy-button" onClick={(event) => void copy(event.currentTarget)}>
        {label}
      </button>
      <span className="copy-status">
        <span aria-hidden="true">{copiedText}</span>
        <span aria-hidden="true">{failedText}</span>
        <span role="status">{result === "copied" ? copiedText : result === "failed" ? failedText : ""}</span>
      </span>
    </>
  );
}

// navigator.clipboard는 https나 localhost에서만 있고, 권한이 거부되면 거절된다. 휴대폰에서 LAN 주소(http)로 개발 서버를 열 때나
// 거절됐을 때를 위해 사용자 클릭 안에서 execCommand('copy')로 한 번 더 시도한다.
async function writeClipboard(text: string, button: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text, button);
  }
}

// 임시 입력란은 버튼과 같은 모달 대화창 안에 둔다. 모달이 열려 있으면 그 밖(body)은 inert라 선택이 되지 않는데도
// execCommand가 true를 돌려주고 이전 클립보드가 남는다. 입력란에 실제로 초점과 선택이 가지 않으면 실패로 알린다.
function legacyCopy(text: string, button: HTMLElement): boolean {
  if (!button.isConnected) return false;
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement("textarea"), { value: text });
  field.tabIndex = -1;
  // 고정 위치라 대화창의 배치(#34의 자리 고정)를 바꾸지 않는다. 16px은 iOS가 확대하지 않는 크기다.
  field.style.cssText = "position:fixed;inset-block-start:0;inset-inline-start:0;inline-size:1px;block-size:1px;padding:0;border:0;font-size:16px;opacity:0";
  (button.closest("dialog[open]") ?? document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.setSelectionRange(0, text.length);
    if (document.activeElement !== field || field.selectionStart !== 0 || field.selectionEnd !== text.length) return false;
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (previousFocus instanceof HTMLElement && document.activeElement !== previousFocus) {
      previousFocus.focus({ preventScroll: true });
    }
  }
}
