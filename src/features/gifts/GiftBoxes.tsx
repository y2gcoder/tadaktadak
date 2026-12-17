import { useRef } from "react";
import { GiftBox, GIFT_BOX_SIZE } from "./GiftBox";

// 선물 깔개 위 자리(48×18 지도 픽셀) 안에서 상자를 놓을 곳(상자 왼쪽 위). 앞줄 가운데부터 채우고 뒷줄로 간다.
// 8픽셀 상자 여섯이 너비 48을 꽉 채우므로 뒷줄은 앞줄과 같은 칸에 놓는다(엇갈리면 상자끼리 겹친다).
// 12개를 넘는 상자는 선물 이름표의 개수로만 알린다.
const SLOTS = [
  [16, 10], [24, 10], [8, 10], [32, 10], [0, 10], [40, 10],
  [16, 2], [24, 2], [8, 2], [32, 2], [0, 2], [40, 2],
] as const;
const AREA = { width: 48, height: 18 } as const;

// 거실 지도의 선물 깔개 위에 남긴 선물 상자를 그린다. LivingRoom이 선물 자리에 얹는다. 상자는 누를 수 없고, 선물은 캐릭터가 앞에서 A로 연다. 공개 전에는 보낸 사람을 모르므로 색은 상자 ID로만 고른다.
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
              left: `${(x / AREA.width) * 100}%`,
              top: `${(y / AREA.height) * 100}%`,
              width: `${(GIFT_BOX_SIZE / AREA.width) * 100}%`,
              height: `${(GIFT_BOX_SIZE / AREA.height) * 100}%`,
            }}
          />
        );
      })}
    </div>
  );
}
