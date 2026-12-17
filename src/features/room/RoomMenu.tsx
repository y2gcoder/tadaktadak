import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { PixelMenuIcon } from "../../components/PixelMenuIcon";
import { navigate } from "../../lib/router";
import "./room-menu.css";

export type RoomPanelKind = "invite" | "personal" | "people";

// 거실 제목 바로 아래의 방 메뉴(#33). 초대·내 개인 코드·참여자는 거실 그림 밖의 글자 버튼으로 두어
// 양말·트리·선물의 누르는 영역과 겹치지 않고, 스크롤하지 않아도 첫 화면에서 보인다. 누르면 RoomPanel이 열린다.
export function RoomMenu({
  participantCount,
  onOpen,
}: {
  participantCount: number;
  // 누른 버튼도 함께 넘긴다. 터치로 누르면 버튼에 초점이 가지 않는 브라우저(WebKit)가 있어 닫을 때 직접 돌려준다.
  onOpen: (panel: RoomPanelKind, trigger: HTMLElement) => void;
}) {
  return (
    <nav className="room-menu" aria-label="방 메뉴">
      <ul className="room-menu__items">
        <li>
          <button type="button" className="room-menu__button" aria-haspopup="dialog" onClick={(event) => onOpen("invite", event.currentTarget)}>
            <PixelMenuIcon kind="invite" />
            초대하기
          </button>
        </li>
        <li>
          <button
            type="button"
            className="room-menu__button"
            aria-haspopup="dialog"
            onClick={(event) => onOpen("personal", event.currentTarget)}
          >
            <PixelMenuIcon kind="personal" />
            내 개인 코드
          </button>
        </li>
        <li>
          <button type="button" className="room-menu__button" aria-haspopup="dialog" onClick={(event) => onOpen("people", event.currentTarget)}>
            <PixelMenuIcon kind="people" />
            참여자 {participantCount}명
          </button>
        </li>
      </ul>
    </nav>
  );
}

// 방을 나가 처음 화면(입장)으로 간다. 제목 줄의 방문 링크와 거실 지도의 나가는 곳이 함께 쓴다.
export const leaveRoom = () => navigate("/");

// 거실 제목 줄 오른쪽의 방문. 처음 화면(입장)으로 돌아가는 링크다.
export function RoomDoorLink() {
  return (
    <a
      className="room-door"
      href="/"
      onClick={(event) => {
        event.preventDefault();
        leaveRoom();
      }}
    >
      <PixelMenuIcon kind="door" />
      처음 화면으로
    </a>
  );
}

export function RoomPanel({
  kind,
  title,
  titleRef,
  descriptionId,
  onClose,
  children,
}: {
  kind: RoomPanelKind | "photos" | "welcome";
  title: ReactNode;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  descriptionId?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const welcomeTitle = useRef<HTMLHeadingElement>(null);
  const isWelcome = kind === "welcome";
  const titleId = useId();

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    panel.showModal();
    (isWelcome ? welcomeTitle.current : close.current)?.focus();
    const dismiss = () => panel.close();
    if (isWelcome) addEventListener("pagehide", dismiss);
    return () => {
      if (isWelcome) removeEventListener("pagehide", dismiss);
      dismiss();
    };
  }, [isWelcome]);

  return (
    <dialog
      ref={dialog}
      className={`room-panel room-panel--${kind}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      {...({ closedby: isWelcome ? "closerequest" : "any" } as object)}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <div className="room-panel__header">
        <h2 id={titleId} ref={isWelcome ? welcomeTitle : titleRef} tabIndex={isWelcome || titleRef ? -1 : undefined}>{title}</h2>
        {!isWelcome && (
          <form method="dialog">
            <button ref={close} type="submit" className="room-panel__close">닫기</button>
          </form>
        )}
      </div>
      <div className="room-panel__body">{children}</div>
      {isWelcome && (
        <form method="dialog" className="room-panel__explore">
          <button type="submit" className="room-panel__close">거실 둘러보기</button>
        </form>
      )}
    </dialog>
  );
}
