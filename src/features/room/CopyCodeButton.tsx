import { useEffect, useRef, useState } from "react";

type Result = "copied" | "failed" | null;
const failedText = "복사하지 못했어요. 코드를 길게 눌러 직접 복사해 주세요.";

// 코드 복사 버튼. 결과는 버튼 밖의 role="status"에 써서 보이는 문구와 낭독 문구를 같게 한다.
// 방 입장 코드가 기본이고, 개인 코드(src/features/reentry/)는 label과 copiedText를 바꿔 쓴다.
export function CopyCodeButton({
  code,
  label = "코드 복사",
  copiedText = "입장 코드를 복사했어요.",
}: {
  code: string;
  label?: string;
  copiedText?: string;
}) {
  const [result, setResult] = useState<Result>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    clearTimeout(timer.current);
    const ok = await writeClipboard(code);
    setResult(ok ? "copied" : "failed");
    timer.current = setTimeout(() => setResult(null), 2500);
  }

  return (
    <>
      <button type="button" className="copy-button" onClick={copy}>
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

// navigator.clipboard는 https나 localhost에서만 있다. 휴대폰에서 LAN 주소(http)로 개발 서버를 열 때를 위해
// 사용자 클릭 안에서 execCommand('copy')로 한 번 더 시도한다.
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

function legacyCopy(text: string): boolean {
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement("textarea"), { value: text });
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(field);
  field.select();
  try {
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
