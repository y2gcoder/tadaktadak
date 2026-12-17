import { useRef, useState } from "react";

// 창(<dialog>)을 열 때마다 새 key를 준다. 창을 그 key로 새로 그려야 닫자마자 다시 열 때가 맞다.
// 닫기(close 이벤트)는 다음 작업에서 오므로, 같은 창을 다시 쓰면 아직 열린 상태라 열기가 무시되고 늦은 닫기가 창을 내린다.
// 새로 그리면 앞 창의 늦은 닫기는 떼어 낸 창에 도착해 아무것도 하지 않는다.
export function useOpening<T = true>() {
  const count = useRef(0);
  const [opened, setOpened] = useState<{ value: T; key: number } | null>(null);
  return {
    opened,
    open: (value: T) => setOpened({ value, key: ++count.current }),
    close: () => setOpened(null),
  };
}
