import { useRef } from "react";
import "./gifts.css";

// 거실 그림(128×144) 픽셀 단위로, 그림 속 선물 앞 바닥에 새 상자를 놓을 자리(상자 왼쪽 위). 선물 이름표는 선물 위쪽에 둬 상자를 가리지 않는다.
// 넘치는 상자는 선물 이름표의 개수로만 알린다.
const SLOTS = [
  [82, 132], [100, 132], [91, 131], [73, 131], [109, 131], [118, 132], [64, 132], [70, 121],
] as const;
const BOX = 8;
const SCENE = { width: 128, height: 144 } as const;
const COLORS = ["rose", "teal", "gold", "plum", "green"] as const;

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
          <svg
            key={id}
            className="gift-boxes__box"
            data-gift-id={id}
            data-color={COLORS[parseInt(id.slice(0, 6), 16) % COLORS.length]}
            data-fresh={!initial.current?.has(id) || undefined}
            style={{
              left: `${(x / SCENE.width) * 100}%`,
              top: `${(y / SCENE.height) * 100}%`,
              width: `${(BOX / SCENE.width) * 100}%`,
              height: `${(BOX / SCENE.height) * 100}%`,
            }}
            viewBox={`0 0 ${BOX} ${BOX}`}
            shapeRendering="crispEdges"
            focusable="false"
          >
            <path className="gift-boxes__outline" d="M0 2h8v6h-8z" />
            <path className="gift-boxes__fill" d="M1 3h6v4h-6z" />
            <path className="gift-boxes__shade" d="M1 6h6v1h-6z" />
            <path className="gift-boxes__ribbon" d="M3 2h2v6h-2zM1 0h2v1h-2zM5 0h2v1h-2zM2 1h4v1h-4z" />
          </svg>
        );
      })}
    </div>
  );
}
