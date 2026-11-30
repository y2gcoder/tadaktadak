import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { navigate } from "../../lib/router";
import "./room-menu.css";

export type RoomPanelKind = "invite" | "personal" | "people";

// 거실 제목 바로 아래의 방 메뉴(#33). 초대·내 개인 코드·참여자는 거실 그림 밖의 글자 버튼으로 두어
// 양말·트리·선물의 누르는 영역과 겹치지 않고, 스크롤하지 않아도 첫 화면에서 보인다. 누르면 RoomPanel이 열린다.
export function RoomMenu({
  participantCount,
  freshEntry,
  onOpen,
}: {
  participantCount: number;
  freshEntry: boolean;
  // 누른 버튼도 함께 넘긴다. 터치로 누르면 버튼에 초점이 가지 않는 브라우저(WebKit)가 있어 닫을 때 직접 돌려준다.
  onOpen: (panel: RoomPanelKind, trigger: HTMLElement) => void;
}) {
  return (
    <nav className="room-menu" aria-label="방 메뉴">
      <ul className="room-menu__items">
        <li>
          <button type="button" className="room-menu__button" aria-haspopup="dialog" onClick={(event) => onOpen("invite", event.currentTarget)}>
            <PixelIcon kind="invite" />
            초대하기
          </button>
        </li>
        <li>
          <button
            type="button"
            className="room-menu__button room-menu__button--personal"
            aria-haspopup="dialog"
            data-fresh={freshEntry || undefined}
            onClick={(event) => onOpen("personal", event.currentTarget)}
          >
            <PixelIcon kind="personal" />
            내 개인 코드
          </button>
        </li>
        <li>
          <button type="button" className="room-menu__button" aria-haspopup="dialog" onClick={(event) => onOpen("people", event.currentTarget)}>
            <PixelIcon kind="people" />
            참여자 {participantCount}명
          </button>
        </li>
      </ul>
      {freshEntry && (
        <p className="room-menu__notice">개인 코드를 받았어요. 다른 기기에서 내 양말을 찾을 때 필요하니 ‘내 개인 코드’에서 복사해 두세요.</p>
      )}
    </nav>
  );
}

// 거실 제목 줄 오른쪽의 방문. 처음 화면(입장)으로 돌아가는 링크다.
export function RoomDoorLink() {
  return (
    <a
      className="room-door"
      href="/"
      onClick={(event) => {
        event.preventDefault();
        navigate("/");
      }}
    >
      <PixelIcon kind="door" />
      처음 화면으로
    </a>
  );
}

// 방 메뉴가 여는 대화창. 거실 대화창과 같은 픽셀 틀을 쓴다. 처음 초점은 늘 맨 위 "닫기"다(내보내기 같은 동작에 먼저 가지 않게).
// 닫히면(닫기·Esc·뒤로 가기·바깥 누르기) onClose가 연 버튼으로 초점을 돌려준다. 브라우저의 초점 복원은 터치에서 믿을 수 없다.
export function RoomPanel({
  kind,
  title,
  titleRef,
  onClose,
  children,
}: {
  kind: RoomPanelKind;
  title: ReactNode;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    close.current?.focus();
    return () => panel?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={`room-panel room-panel--${kind}`}
      aria-labelledby={titleId}
      // 바깥을 누르면 닫는다(지원하는 브라우저). 지원하지 않아도 닫기 버튼과 Esc·뒤로 가기 동작으로 닫힌다.
      {...({ closedby: "any" } as object)}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <div className="room-panel__header">
        <h2 id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{title}</h2>
        <form method="dialog">
          <button ref={close} type="submit" className="room-panel__close">닫기</button>
        </form>
      </div>
      <div className="room-panel__body">{children}</div>
    </dialog>
  );
}

// 8×8 칸 픽셀 아이콘. 글자 버튼 옆 장식이라 낭독기에는 숨긴다.
function PixelIcon({ kind }: { kind: RoomPanelKind | "door" }) {
  const pixels: Record<typeof kind, ReactNode> = {
    invite: (
      <>
        <rect x="0" y="1" width="8" height="6" fill="#fff0db" />
        <rect x="1" y="2" width="1" height="1" fill="#b4565a" />
        <rect x="2" y="3" width="1" height="1" fill="#b4565a" />
        <rect x="3" y="4" width="2" height="1" fill="#b4565a" />
        <rect x="5" y="3" width="1" height="1" fill="#b4565a" />
        <rect x="6" y="2" width="1" height="1" fill="#b4565a" />
      </>
    ),
    personal: (
      <>
        <rect x="0" y="2" width="3" height="3" fill="#ffd592" />
        <rect x="1" y="3" width="1" height="1" fill="#2c222c" />
        <rect x="3" y="3" width="5" height="1" fill="#ffd592" />
        <rect x="5" y="4" width="1" height="2" fill="#ffd592" />
        <rect x="7" y="4" width="1" height="1" fill="#ffd592" />
      </>
    ),
    people: (
      <>
        <rect x="1" y="1" width="2" height="2" fill="#fff0db" />
        <rect x="0" y="4" width="4" height="3" fill="#6fb6a6" />
        <rect x="5" y="1" width="2" height="2" fill="#fff0db" />
        <rect x="4" y="4" width="4" height="3" fill="#d66f6f" />
      </>
    ),
    door: (
      <>
        <rect x="1" y="0" width="6" height="8" fill="#8e665f" />
        <rect x="2" y="1" width="4" height="7" fill="#c29c7b" />
        <rect x="3" y="2" width="2" height="2" fill="#a6806f" />
        <rect x="5" y="5" width="1" height="1" fill="#ffd592" />
      </>
    ),
  };
  return (
    <svg className="room-menu__icon" viewBox="0 0 8 8" width="16" height="16" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      {pixels[kind]}
    </svg>
  );
}
