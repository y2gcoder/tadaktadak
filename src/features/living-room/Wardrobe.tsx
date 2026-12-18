import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { HERO_COLOR_IDS, HERO_COLORS, type HeroColor } from "../../../shared/hero-colors";
import { Hero } from "./game/Hero";

// 옷장 대화창(#116). 견본에서 하나를 고르면 바로 캐릭터에 입혀 보이고(onPreview), 입기로 저장한다.
// 첫 칸은 `기본 색`이다. 고른 색을 지우고(null 저장) 선반 순서의 기본 색으로 돌아간다. 기본 색은 선반 자리를 따라가므로
// 앞사람이 나가면 바뀔 수 있다. 같은 색을 골라 두면 자리가 바뀌어도 그대로다.
// 닫기·Esc로 닫으면 미리 입혀 본 색을 버리고 원래 색으로 돌아간다(onPreview(null)).
export function Wardrobe({ saved, fallback, onPreview, onSave, onClose }: {
  // 저장된 색. null이면 고르지 않아 기본 색(fallback)을 입고 있다.
  saved: HeroColor | null;
  // 선반 순서의 기본 색.
  fallback: HeroColor;
  // 미리 입힐 견본. "default"는 기본 색 칸(색은 받는 쪽이 지금 선반 자리로 계산한다), null은 미리보기를 끝낸다.
  onPreview: (color: HeroColor | "default" | null) => void;
  onSave: (color: HeroColor | null) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const wornButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // 고른 견본. 아직 아무것도 고르지 않았으면 저장된 색(다른 기기가 바꾸면 그 색)을 따라간다.
  const [chosen, setChosen] = useState<{ color: HeroColor | null } | null>(null);
  const picked = chosen ? chosen.color : saved;
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const fallbackName = `기본 색 · ${HERO_COLORS[fallback].name}`;
  const swatches: Array<{ color: HeroColor | null; shown: HeroColor; name: string }> = [
    { color: null, shown: fallback, name: fallbackName },
    ...HERO_COLOR_IDS.map((color) => ({ color, shown: color, name: HERO_COLORS[color].name })),
  ];

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel || panel.open) return;
    panel.showModal();
    // 처음 초점은 지금 입고 있는 견본에 둔다. 화면 읽기 프로그램이 지금 색부터 읽는다.
    wornButton.current?.focus();
  }, []);

  function pick(color: HeroColor | null) {
    // 입기를 보낸 동안에는 보낸 견본을 그대로 둔다(초점은 그대로 견본 사이를 옮길 수 있다).
    if (saving) return;
    setChosen({ color });
    setFailed(false);
    onPreview(color ?? "default");
  }

  async function save() {
    if (saving) return;
    // 아무 견본도 고르지 않았으면 저장할 것이 없다. 쓰기 없이 닫는다(다른 기기가 바꾼 색을 되돌리지 않게).
    if (!chosen) {
      dialog.current?.close();
      return;
    }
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
          <Hero facing="down" walking={false} stride={0} color={picked ?? fallback} />
        </div>
        <div>
          <h2 id={titleId}>옷장</h2>
          <p id={descriptionId}>모자와 목도리 색을 골라요. 내 양말과 트리 장식도 같은 색이 돼요.</p>
          <p className="winter-room__wardrobe-picked" role="status">
            고른 색: {picked ? HERO_COLORS[picked].name : fallbackName}
          </p>
        </div>
      </div>
      <div className="winter-room__swatches" role="group" aria-label="색 견본">
        {swatches.map(({ color, shown, name }) => {
          const [light, dark] = HERO_COLORS[shown].tint;
          return (
            <button
              key={color ?? "default"}
              ref={color === saved ? wornButton : undefined}
              type="button"
              className="winter-room__swatch"
              aria-pressed={color === picked}
              aria-disabled={saving || undefined}
              aria-label={name}
              data-color={color ?? "default"}
              style={{ "--swatch-light": light, "--swatch-dark": dark } as CSSProperties}
              onClick={() => pick(color)}
            >
              {color === null && <span className="winter-room__swatch-default" aria-hidden="true">기본</span>}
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
