import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

// 카드·선물 작성 창이 화면 키보드에 가리지 않게 한다(#37).
// iOS Safari와 Android Chrome은 키보드가 열려도 레이아웃 뷰포트(dvh)를 줄이지 않고 보이는 영역(visualViewport)만 줄인다.
// 그래서 창의 위치와 최대 높이를 보이는 영역에 맞추고(--viewport-*), 보내기 버튼 줄은 창 아래쪽에 붙여 둔다.
export function useFitToVisualViewport(dialog: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const panel = dialog.current;
    const viewport = window.visualViewport;
    if (!panel || !viewport) return;
    const update = () => {
      panel.style.setProperty("--viewport-block-size", `${viewport.height}px`);
      panel.style.setProperty("--viewport-offset-top", `${viewport.offsetTop}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [dialog]);
}

// 창 아래쪽에 붙는 보내기 버튼 줄. 높이를 창에 알려(--composer-footer-size) 포커스된 입력란이 이 줄 밑으로 숨지 않게 스크롤 여백으로 쓴다.
export function ComposerFooter({ children }: { children: ReactNode }) {
  const footer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = footer.current;
    const panel = element?.closest("dialog");
    if (!element || !panel) return;
    const observer = new ResizeObserver(() => {
      panel.style.setProperty("--composer-footer-size", `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      panel.style.removeProperty("--composer-footer-size");
    };
  }, []);
  return <div ref={footer} className="card-composer__footer">{children}</div>;
}
