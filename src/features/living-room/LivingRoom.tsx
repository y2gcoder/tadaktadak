import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ROOM_PARTICIPANT_LIMIT } from "../../../shared/rooms";
import winterRoom from "./assets/winter-room.png";
import extendedRoom from "./assets/winter-room-extended.png";
import { RoomAmbience, useRoomMotion } from "./RoomAmbience";
import "./living-room.css";

const objects = {
  window: { title: "창문", description: "창 너머로 눈 덮인 나무와 작은 달이 보인다." },
  tree: { title: "트리", description: "초록 가지 사이로 작은 장식들이 반짝인다." },
  fireplace: { title: "벽난로", description: "장작이 타닥타닥 타고 있다. 손을 가까이 대니 따뜻하다." },
  gifts: { title: "선물", description: "트리 아래에 리본으로 묶인 선물이 놓여 있다." },
} as const;

type RoomObject = keyof typeof objects;
type Selection = { object: RoomObject } | { participantId: string };

export type LivingRoomParticipant = {
  id: string;
  name: string;
};

export type LivingRoomProps = {
  name: string;
  participants: readonly LivingRoomParticipant[];
  currentParticipantId: string;
  onReadCards?: (participantId: string) => void;
  onWriteCard?: (participantId: string) => void;
  // 트리 그림 위에 겹쳐 그릴 장식(#8)과, 트리 대화창의 "장식 달기" 동작.
  treeDecorations?: ReactNode;
  onDecorateTree?: () => void;
  // 트리 아래 선물(#25): 그림 위에 놓인 상자와, 선물 이름표·대화창의 문장과 동작.
  giftBoxes?: ReactNode;
  photoFrame?: ReactNode;
  gifts?: { label: string; description: string; actions: readonly RoomAction[] };
  // 제목 줄 오른쪽(없으면 참여자 수)과 제목 아래 방 메뉴(#33). 거실 그림 밖이라 물건의 누르는 영역과 겹치지 않는다.
  titleAside?: ReactNode;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  menu?: ReactNode;
  hint?: string;
};

export type RoomAction = { label: string; onSelect: () => void };

const stockingColors = ["rose", "teal", "gold", "plum"] as const;
const ORIGINAL_MANTEL_SLOTS = 4;
const MANTEL_EXTENSION = 42;

function fitMantelNames(mantel: HTMLElement) {
  for (const label of mantel.querySelectorAll<HTMLElement>(".winter-room__stocking-name")) {
    const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(label);
    const maxHeight = 3 * parseFloat(lineHeight) + parseFloat(paddingTop) + parseFloat(paddingBottom);
    label.style.removeProperty("--stocking-name-width");
    for (const width of [1.125, 1.25, 1.5, 2, 3, 4, 6, 8]) {
      if (label.scrollWidth <= label.clientWidth && label.clientHeight <= maxHeight) break;
      label.style.setProperty("--stocking-name-width", String(width));
    }
  }
}

export function LivingRoom({
  name,
  participants,
  currentParticipantId,
  onReadCards,
  onWriteCard,
  treeDecorations,
  onDecorateTree,
  giftBoxes,
  photoFrame,
  gifts,
  titleAside,
  titleRef,
  menu,
  hint = "방 안의 물건을 눌러 살펴보세요.",
}: LivingRoomProps) {
  const titleId = useId();
  const dialogTitleId = useId();
  const dialogDescriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const mantel = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const motion = useRoomMotion();
  const expanded = participants.length > ORIGINAL_MANTEL_SLOTS;
  const mantelCount = Math.min(participants.length, expanded ? ROOM_PARTICIPANT_LIMIT : ORIGINAL_MANTEL_SLOTS);
  const mantelParticipants = participants.slice(0, mantelCount);
  const mantelLabels = JSON.stringify(mantelParticipants.map(({ id, name }) => [id, name]));
  const extension = expanded ? MANTEL_EXTENSION : 0;
  const selectedParticipant = selection && "participantId" in selection
    ? participants.find(({ id }) => id === selection.participantId)
    : undefined;
  const isOwnStocking = selectedParticipant?.id === currentParticipantId;
  const cardAction = isOwnStocking ? onReadCards : onWriteCard;
  const details = selectedParticipant
    ? {
        title: isOwnStocking ? `내 양말 · ${selectedParticipant.name}` : `${selectedParticipant.name}의 양말`,
        description: isOwnStocking
          ? "친구들이 내게 남겨 준 카드가 여기에 모인다."
          : "이 양말에 카드를 넣어 마음을 전할 수 있다.",
      }
    : selection && "object" in selection
      ? selection.object === "gifts" && gifts ? { title: objects.gifts.title, description: gifts.description } : objects[selection.object]
      : undefined;
  const hasDetails = Boolean(details);
  const treeAction = selection && "object" in selection && selection.object === "tree" ? onDecorateTree : undefined;
  const giftActions = selection && "object" in selection && selection.object === "gifts" ? gifts?.actions ?? [] : [];

  useLayoutEffect(() => {
    const group = mantel.current;
    const scene = group?.parentElement;
    if (!expanded || !group || !scene) return;
    const fit = () => fitMantelNames(group);
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(scene);
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      resize.disconnect();
      document.fonts.removeEventListener("loadingdone", fit);
    };
  }, [expanded, mantelLabels]);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (selection && hasDetails && !panel.open) panel.showModal();
    if (!hasDetails && panel.open) panel.close();
  }, [selection, hasDetails]);

  function renderObject(object: RoomObject) {
    return (
      <button
        className={`winter-room__object winter-room__object--${object}`}
        type="button"
        aria-haspopup="dialog"
        onClick={(event) => {
          // 터치로 연 선물함도 닫을 때 거실의 선물 버튼으로 돌아간다.
          if (object === "gifts") event.currentTarget.focus({ preventScroll: true });
          setSelection({ object });
        }}
      >
        <span className="winter-room__object-label">{object === "gifts" && gifts ? gifts.label : objects[object].title}</span>
      </button>
    );
  }

  function renderStocking(participant: LivingRoomParticipant, index: number) {
    const own = participant.id === currentParticipantId;
    const staggered = expanded && index < mantelCount;
    return (
      <button
        key={participant.id}
        className="winter-room__stocking"
        type="button"
        data-color={stockingColors[index % stockingColors.length]}
        data-own={own}
        style={staggered ? { gridColumn: index + 1 } : undefined}
        aria-label={`${participant.name}의 양말${own ? " (나)" : ""}`}
        aria-haspopup="dialog"
        onClick={(event) => {
          if (staggered) event.currentTarget.focus({ preventScroll: true });
          if (!own && onWriteCard) onWriteCard(participant.id);
          else setSelection({ participantId: participant.id });
        }}
      >
        <span className="winter-room__stocking-sprite" aria-hidden="true" />
        <span className="winter-room__stocking-name">{participant.name}</span>
        {own && <span className="winter-room__stocking-owner" aria-hidden="true">나</span>}
      </button>
    );
  }

  return (
    <section className="winter-room" aria-labelledby={titleId}>
      <div className="winter-room__frame">
        <header className="winter-room__header">
          <p className="winter-room__brand">타닥타닥</p>
          <div className="winter-room__title-row">
            <h1 id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{name}</h1>
            {titleAside ?? <p>참여자 {participants.length}명</p>}
          </div>
          {menu}
        </header>

        <div className="winter-room__scene" data-motion={motion.paused ? "paused" : "running"}
          data-staggered-stockings={expanded ? mantelCount : undefined}>
          <img src={expanded ? extendedRoom : winterRoom} alt="" width="128" height={144 + extension} />
          <RoomAmbience extension={extension} />
          {treeDecorations}
          {giftBoxes}
          {renderObject("window")}
          {photoFrame}
          {renderObject("tree")}
          {participants.length > 0 && (
            <div ref={mantel} className="winter-room__mantel" role="group" aria-label="벽난로 위 양말">
              {mantelParticipants.map(renderStocking)}
            </div>
          )}
          {renderObject("fireplace")}
          {renderObject("gifts")}
        </div>

        {participants.length > mantelCount && (
          <div className="winter-room__more-stockings" role="group" aria-label="더 걸린 양말">
            {participants.slice(mantelCount).map((participant, index) => renderStocking(participant, mantelCount + index))}
          </div>
        )}

        <div className="winter-room__footer">
          <p className="winter-room__hint">{hint}</p>
          {/* 벽난로 불빛과 창밖 눈(#59)을 함께 멈추고 다시 켠다. 기기의 동작 줄이기가 켜져 있으면 멈춘 채로 둔다. */}
          <button className="winter-room__motion" type="button" disabled={motion.reduced} onClick={motion.toggle}>
            {motion.reduced ? "움직임 꺼짐(기기 설정)" : motion.paused ? "움직임 다시 켜기" : "움직임 멈추기"}
          </button>
        </div>
      </div>

      <dialog
        ref={dialog}
        className="winter-room__dialog"
        aria-labelledby={dialogTitleId}
        aria-describedby={dialogDescriptionId}
        onClose={(event) => {
          // 이전 대화창의 닫기 이벤트가 다음 대화창을 연 뒤 도착할 수 있다.
          if (!event.currentTarget.open) setSelection(null);
        }}
      >
        <h2 id={dialogTitleId}>{details?.title}</h2>
        <p id={dialogDescriptionId}>{details?.description}</p>
        <div className="winter-room__dialog-actions">
          {selectedParticipant && cardAction && (
            <button
              type="button"
              className="winter-room__card-action"
              onClick={() => {
                dialog.current?.close();
                cardAction(selectedParticipant.id);
              }}
            >
              {isOwnStocking ? "받은 카드 보기" : "카드 쓰기"}
            </button>
          )}
          {treeAction && (
            <button
              type="button"
              className="winter-room__card-action"
              onClick={() => {
                dialog.current?.close();
                treeAction();
              }}
            >
              장식 달기
            </button>
          )}
          {giftActions.map((action, index) => (
            <button
              key={action.label}
              type="button"
              className={index === 0 ? "winter-room__card-action" : undefined}
              onClick={() => {
                dialog.current?.close();
                action.onSelect();
              }}
            >
              {action.label}
            </button>
          ))}
          <form method="dialog">
            <button type="submit">닫기</button>
          </form>
        </div>
      </dialog>
    </section>
  );
}
