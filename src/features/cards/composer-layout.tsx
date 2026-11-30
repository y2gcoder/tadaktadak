import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

// 카드·선물 작성 창이 화면 키보드에 가리지 않게 한다(#37).
// iOS Safari와 Android Chrome은 키보드가 열려도 레이아웃 뷰포트(dvh)를 줄이지 않고 보이는 영역(visualViewport)만 줄인다.
// 그래서 창의 위치와 최대 높이를 보이는 영역에 맞추고(--viewport-*), 보내기 버튼 줄은 창 아래쪽에 붙여 둔다.
// 보이는 높이가 낮으면(키보드가 열린 작은 화면) data-compact로 버튼 줄을 줄이고, 초점 받은 입력란을 버튼 줄 위로 다시 보이게 한다.
const COMPACT_BELOW_PX = 480;

export function useFitToVisualViewport(dialog: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const panel = dialog.current;
    const viewport = window.visualViewport;
    if (!panel || !viewport) return;
    let frame = 0;
    const update = () => {
      panel.style.setProperty("--viewport-block-size", `${viewport.height}px`);
      panel.style.setProperty("--viewport-offset-top", `${viewport.offsetTop}px`);
      panel.toggleAttribute("data-compact", viewport.height < COMPACT_BELOW_PX);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => revealFocusedField(panel));
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [dialog]);
}

// 창 아래쪽에 붙는 보내기 버튼 줄. 높이를 창에 알려(--composer-footer-size) 포커스된 입력란이 이 줄 밑으로 숨지 않게 스크롤 여백으로 쓰고,
// 높이가 바뀌면(오류 문구가 붙거나 줄어들 때) 초점 받은 입력란을 다시 보이게 한다.
export function ComposerFooter({ children }: { children: ReactNode }) {
  const footer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = footer.current;
    const panel = element?.closest("dialog");
    if (!element || !panel) return;
    const observer = new ResizeObserver(() => {
      panel.style.setProperty("--composer-footer-size", `${element.offsetHeight}px`);
      revealFocusedField(panel);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      panel.style.removeProperty("--composer-footer-size");
    };
  }, []);
  return <div ref={footer} className="card-composer__footer">{children}</div>;
}

// 키보드가 열리며 보이는 영역이 줄어도 브라우저는 이미 초점이 있는 입력란을 창 안에서 다시 스크롤하지 않는다.
// 창의 scroll-padding(버튼 줄 높이)을 지키며 가장 가까운 위치로만 옮겨, 사용자가 스크롤해 둔 자리를 크게 흔들지 않는다.
function revealFocusedField(panel: HTMLElement): void {
  const field = document.activeElement;
  if (!(field instanceof HTMLTextAreaElement) || !panel.contains(field)) return;
  field.scrollIntoView({ block: "nearest", inline: "nearest" });
  revealCaret(field);
}

// 입력란이 낮아져도 브라우저는 입력란 안을 커서 자리로 다시 스크롤하지 않는다(같은 선택을 다시 지정해도 마찬가지다).
// 같은 글꼴·줄바꿈 폭의 숨은 상자로 커서 줄 위치를 재고, 커서 줄이 입력란 밖이면 입력란 안만 스크롤한다. 초점과 선택은 건드리지 않는다.
// 커서는 선택에서 움직이는 끝이다. Shift+↑처럼 뒤로 늘린 선택(backward)이면 시작점, 아니면 끝점.
function revealCaret(field: HTMLTextAreaElement): void {
  const style = getComputedStyle(field);
  const paddingTop = parseFloat(style.paddingTop);
  const paddingBottom = parseFloat(style.paddingBottom);
  const mirror = document.createElement("div");
  for (const property of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "wordBreak", "overflowWrap", "tabSize"] as const) {
    mirror.style[property] = style[property];
  }
  Object.assign(mirror.style, {
    position: "absolute",
    top: "0",
    left: "0",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    boxSizing: "content-box",
    border: "0",
    padding: "0",
    width: `${field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)}px`,
  });
  const caret = field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd;
  mirror.textContent = field.value.slice(0, caret);
  const marker = mirror.appendChild(document.createElement("span"));
  marker.textContent = "​";
  document.body.append(mirror);
  const caretTop = paddingTop + marker.offsetTop;
  const lineHeight = parseFloat(style.lineHeight) || marker.offsetHeight;
  mirror.remove();
  if (caretTop < field.scrollTop + paddingTop) field.scrollTop = caretTop - paddingTop;
  else if (caretTop + lineHeight > field.scrollTop + field.clientHeight - paddingBottom) {
    field.scrollTop = caretTop + lineHeight + paddingBottom - field.clientHeight;
  }
}
