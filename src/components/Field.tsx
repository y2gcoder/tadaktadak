import type { ComponentProps } from "react";

// 라벨과 오류 문장을 입력란에 잇는다. 오류가 있을 때만 aria-describedby로 오류를 가리킨다.
export function Field({ id, label, error, ...inputProps }: { id: string; label: string; error: string | null } & ComponentProps<"input">) {
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input {...inputProps} id={id} aria-invalid={error !== null} aria-describedby={error ? errorId : undefined} />
      {error ? (
        <p id={errorId} className="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
