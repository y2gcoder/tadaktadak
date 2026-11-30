import type { ComponentProps } from "react";

// 라벨과 오류 문장을 입력란에 잇는다. 오류가 있을 때만 aria-describedby로 오류를 가리킨다.
// 입력란은 기본 size(20자)만큼의 고유 너비가 있어 그대로 두면 감싼 그리드 열이 그보다 줄지 않는다(320px 화면 가로 넘침).
// 너비를 칸의 100%로 정하면 고유 너비가 최소 크기로 쓰이지 않으므로, 테두리·안쪽 여백까지 포함해 칸 너비에 맞춘다.
export function Field({
  id,
  label,
  error,
  className,
  ...inputProps
}: { id: string; label: string; error: string | null } & ComponentProps<"input">) {
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        {...inputProps}
        id={id}
        className={className ? `box-border w-full ${className}` : "box-border w-full"}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
