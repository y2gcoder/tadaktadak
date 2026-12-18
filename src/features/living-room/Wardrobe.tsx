import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { HERO_COLOR_IDS, HERO_COLORS, type HeroColor } from "../../../shared/hero-colors";
import { Hero } from "./game/Hero";

// 옷장 대화창(#116). 24색 견본에서 하나를 고르면 바로 캐릭터에 입혀 보이고(onPreview), 입기로 저장한다.
// 닫기·Esc로 닫으면 미리 입혀 본 색을 버리고 원래 색으로 돌아간다(onPreview(null)).
export function Wardrobe({ worn, onPreview, onSave, onClose }: {
  // 지금 입고 있는 색(고르지 않았으면 선반 순서의 기본 색).
  worn: HeroColor;
  onPreview: (color: HeroColor | null) => void;
  onSave: (color: HeroColor) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const wornButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [picked, setPicked] = useState(worn);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel || panel.open) return;
    panel.showModal();
    // 처음 초점은 지금 입고 있는 색에 둔다. 화면 읽기 프로그램이 지금 색부터 읽는다.
    wornButton.current?.focus();
  }, []);

  function pick(color: HeroColor) {
    setPicked(color);
    setFailed(false);
    onPreview(color);
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(picked);
      dialog.current?.close();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="winter-room__dialog winter-room__wardrobe"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        if (saving) event.preventDefault();
      }}
      onClose={() => {
        onPreview(null);
        onClose();
      }}
    >
      <div className="winter-room__wardrobe-head">
        <div className="winter-room__wardrobe-preview" aria-hidden="true">
          <Hero facing="down" walking={false} stride={0} color={picked} />
        </div>
        <div>
          <h2 id={titleId}>옷장</h2>
          <p id={descriptionId}>모자와 목도리 색을 골라요. 내 양말도 같은 색이 돼요.</p>
          <p className="winter-room__wardrobe-picked" role="status">고른 색: {HERO_COLORS[picked].name}</p>
        </div>
      </div>
      <div className="winter-room__swatches" role="group" aria-label="색 견본">
        {HERO_COLOR_IDS.map((color) => {
          const [light, dark] = HERO_COLORS[color].tint;
          return (
            <button
              key={color}
              ref={color === worn ? wornButton : undefined}
              type="button"
              className="winter-room__swatch"
              aria-pressed={color === picked}
              data-color={color}
              style={{ "--swatch-light": light, "--swatch-dark": dark } as CSSProperties}
              onClick={() => pick(color)}
            >
              <span className="visually-hidden">{HERO_COLORS[color].name}</span>
            </button>
          );
        })}
      </div>
      {failed && <p className="winter-room__wardrobe-error" role="alert">색을 저장하지 못했어요. 다시 눌러 주세요.</p>}
      <div className="winter-room__dialog-actions">
        <button type="button" className="winter-room__card-action" aria-disabled={saving || undefined} onClick={save}>
          {saving ? "입는 중…" : "입기"}
        </button>
        <form method="dialog">
          <button type="submit" disabled={saving}>닫기</button>
        </form>
      </div>
    </dialog>
  );
}
