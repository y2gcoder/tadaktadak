import { useRef } from "react";
import { GiftBox, GIFT_BOX_SIZE } from "./GiftBox";

// 거실 그림(128×144) 픽셀 단위로, 그림 속 선물 앞 바닥에 새 상자를 놓을 자리(상자 왼쪽 위). 선물 이름표는 선물 위쪽에 둬 상자를 가리지 않는다.
// 넘치는 상자는 선물 이름표의 개수로만 알린다.
const SLOTS = [
  [82, 132], [100, 132], [91, 131], [73, 131], [109, 131], [118, 132], [64, 132], [70, 121],
  [55, 132], [61, 121], [52, 122], [43, 121],
] as const;
const SCENE = { width: 128, height: 144 } as const;

// 거실 그림 위에 남긴 선물 상자를 그린다. 누르는 것은 선물 버튼이 받는다. 공개 전에는 보낸 사람을 모르므로 색은 상자 ID로만 고른다.
// 처음 읽은 뒤 새로 놓인 상자(내가 방금 남긴 것, 열린 거실에서 다른 사람이 남긴 것)는 떨어지는 움직임으로 알아볼 수 있다.
export function GiftBoxes({ ids }: { ids: readonly string[] | null }) {
  const initial = useRef<Set<string> | null>(null);
  if (ids && !initial.current) initial.current = new Set(ids);
  if (!ids) return null;
  return (
    <div className="gift-boxes" aria-hidden="true" data-count={ids.length}>
      {ids.slice(0, SLOTS.length).map((id, index) => {
        const [x, y] = SLOTS[index]!;
        return (
          <GiftBox
            key={id}
            giftId={id}
            className="gift-boxes__box"
            fresh={!initial.current?.has(id)}
            style={{
              left: `${(x / SCENE.width) * 100}%`,
              top: `${(y / SCENE.height) * 100}%`,
              width: `${(GIFT_BOX_SIZE / SCENE.width) * 100}%`,
              height: `${(GIFT_BOX_SIZE / SCENE.height) * 100}%`,
            }}
          />
        );
      })}
    </div>
  );
}
