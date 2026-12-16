import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ROOM_PARTICIPANT_LIMIT } from "../../../shared/rooms";
import winterRoom from "./assets/winter-room.png";
import extendedRoom from "./assets/winter-room-extended.png";
import { Hero, type HeroTint } from "./game/Hero";
import { LowerFloor } from "./game/LowerFloor";
import {
  camera, createRoomMap, facingTarget, mapSize, step, TILE, VIEW, type Direction, type Hero as HeroState, type Target,
} from "./game/room-map";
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
  // 액자 그림과, 캐릭터가 액자 앞에서 살펴보기를 누를 때 여는 동작.
  photoFrame?: ReactNode;
  onOpenPhoto?: () => void;
  gifts?: { label: string; description: string; actions: readonly RoomAction[] };
  // 제목 줄 오른쪽(없으면 참여자 수)과 제목 아래 방 메뉴(#33).
  titleAside?: ReactNode;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  menu?: ReactNode;
  hint?: string;
};

export type RoomAction = { label: string; onSelect: () => void };

const stockingColors = ["rose", "teal", "gold", "plum"] as const satisfies readonly HeroTint[];
const ORIGINAL_MANTEL_SLOTS = 4;
const MANTEL_EXTENSION = 42;
// 한 칸 걷는 시간. 누르고 있으면 이 간격으로 계속 걷는다.
const STEP_MS = 150;

const PAD: ReadonlyArray<readonly [Direction, string]> = [
  ["up", "위로 걷기"],
  ["left", "왼쪽으로 걷기"],
  ["right", "오른쪽으로 걷기"],
  ["down", "아래로 걷기"],
];
const KEY_DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

// 대화창이나 열린 화면(모두 <dialog>)이 떠 있는 동안에는 걷지 않는다.
const dialogOpen = () => document.querySelector("dialog[open]") !== null;

type Walker = { sceneHeight: number; hero: HeroState; stride: number };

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
  onOpenPhoto,
  gifts,
  titleAside,
  titleRef,
  menu,
  hint = "패드로 걷고, 물건 앞에서 A를 눌러 살펴보세요.",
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
  const map = useMemo(() => createRoomMap(mantelCount), [mantelCount]);
  const { width: mapWidth, height: mapHeight } = mapSize(map);
  const [walker, setWalker] = useState<Walker>({ sceneHeight: map.sceneHeight, hero: map.spawn, stride: 0 });
  // 양말이 5개를 넘어 지도가 바뀌면 현관 매트에서 다시 시작한다.
  const current = walker.sceneHeight === map.sceneHeight ? walker : { sceneHeight: map.sceneHeight, hero: map.spawn, stride: 0 };
  const latest = useRef({ map, walker: current, reduced: motion.reduced });
  latest.current = { map, walker: current, reduced: motion.reduced };
  const [walking, setWalking] = useState(false);
  const walkTimer = useRef(0);
  const held = useRef<{ direction: Direction; timer: number } | null>(null);
  const pointerPressed = useRef(false);
  const { hero } = current;
  const view = camera(hero, map);
  const target = facingTarget(hero, map);
  const targetName = target ? nameOf(target) : null;
  const myIndex = participants.findIndex(({ id }) => id === currentParticipantId);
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

  useEffect(() => {
    const stop = () => release();
    addEventListener("blur", stop);
    return () => {
      removeEventListener("blur", stop);
      stop();
      window.clearTimeout(walkTimer.current);
    };
  }, []);

  function stockingName(participant: LivingRoomParticipant) {
    return `${participant.name}의 양말${participant.id === currentParticipantId ? " (나)" : ""}`;
  }

  function nameOf(target: Target): string {
    if (target.kind === "stocking") {
      const participant = mantelParticipants[target.slot];
      return participant ? stockingName(participant) : "양말";
    }
    if (target.object === "photo") return "액자";
    if (target.object === "gifts" && gifts) return gifts.label;
    return objects[target.object].title;
  }

  function openStocking(participant: LivingRoomParticipant) {
    if (participant.id !== currentParticipantId && onWriteCard) onWriteCard(participant.id);
    else setSelection({ participantId: participant.id });
  }

  // 캐릭터가 마주 본 물건의 대화창이나 화면을 연다.
  function interact(target: Target) {
    if (target.kind === "stocking") {
      const participant = mantelParticipants[target.slot];
      if (participant) openStocking(participant);
      return;
    }
    if (target.object === "photo") onOpenPhoto?.();
    else setSelection({ object: target.object });
  }

  function walk(direction: Direction) {
    if (dialogOpen()) {
      release();
      return;
    }
    const { map, walker, reduced } = latest.current;
    const next = step(walker.hero, direction, map);
    if (next === walker.hero) return;
    const moved = next.x !== walker.hero.x || next.y !== walker.hero.y;
    const updated = { sceneHeight: map.sceneHeight, hero: next, stride: walker.stride + (moved ? 1 : 0) };
    latest.current = { ...latest.current, walker: updated };
    setWalker(updated);
    if (!moved || reduced) return;
    setWalking(true);
    window.clearTimeout(walkTimer.current);
    walkTimer.current = window.setTimeout(() => setWalking(false), STEP_MS);
  }

  function press(direction: Direction) {
    release();
    walk(direction);
    held.current = { direction, timer: window.setInterval(() => walk(direction), STEP_MS) };
  }

  function release(direction?: Direction) {
    if (!held.current || (direction && held.current.direction !== direction)) return;
    window.clearInterval(held.current.timer);
    held.current = null;
  }

  // 그림 속 물건과 양말은 보이기만 하고 누를 수 없다. 여는 것은 캐릭터가 앞에 서서 A를 누를 때뿐이다.
  function renderObject(object: RoomObject) {
    return (
      <span className={`winter-room__object winter-room__object--${object}`} aria-hidden="true">
        <span className="winter-room__object-label">{object === "gifts" && gifts ? gifts.label : objects[object].title}</span>
      </span>
    );
  }

  function renderStockingContent(participant: LivingRoomParticipant) {
    return (
      <>
        <span className="winter-room__stocking-sprite" aria-hidden="true" />
        <span className="winter-room__stocking-name">{participant.name}</span>
        {participant.id === currentParticipantId && <span className="winter-room__stocking-owner" aria-hidden="true">나</span>}
      </>
    );
  }

  function renderMantelStocking(participant: LivingRoomParticipant, index: number) {
    return (
      <span
        key={participant.id}
        className="winter-room__stocking"
        data-color={stockingColors[index % stockingColors.length]}
        data-own={participant.id === currentParticipantId}
        style={expanded ? { gridColumn: index + 1 } : undefined}
      >
        {renderStockingContent(participant)}
      </span>
    );
  }

  // 선반에 걸지 못한 7번째부터의 양말은 지도 밖 목록이라 지금처럼 눌러서 연다.
  function renderMoreStocking(participant: LivingRoomParticipant, index: number) {
    return (
      <button
        key={participant.id}
        className="winter-room__stocking"
        type="button"
        data-color={stockingColors[index % stockingColors.length]}
        data-own={participant.id === currentParticipantId}
        aria-label={stockingName(participant)}
        aria-haspopup="dialog"
        onClick={() => openStocking(participant)}
      >
        {renderStockingContent(participant)}
      </button>
    );
  }

  return (
    <section
      className="winter-room"
      aria-labelledby={titleId}
      onKeyDown={(event) => {
        const direction = KEY_DIRECTIONS[event.key];
        if (!direction || dialogOpen()) return;
        event.preventDefault();
        if (!event.repeat) press(direction);
      }}
      onKeyUp={(event) => {
        const direction = KEY_DIRECTIONS[event.key];
        if (direction) release(direction);
      }}
    >
      <div className="winter-room__frame">
        <header className="winter-room__header">
          <p className="winter-room__brand">타닥타닥</p>
          <div className="winter-room__title-row">
            <h1 id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{name}</h1>
            {titleAside ?? <p>참여자 {participants.length}명</p>}
          </div>
          {menu}
        </header>

        {/* 화면은 지도의 VIEW만큼을 보여 주고, 지도는 캐릭터를 따라 칸 단위로 움직인다. */}
        <div className="winter-room__viewport" data-instant={motion.reduced || undefined}>
          <div
            className="winter-room__map"
            style={{
              aspectRatio: `${mapWidth} / ${mapHeight}`,
              inlineSize: `${(mapWidth / VIEW.width) * 100}%`,
              transform: `translate(${(-view.x / mapWidth) * 100}%, ${(-view.y / mapHeight) * 100}%)`,
            }}
          >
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
                <div ref={mantel} className="winter-room__mantel" aria-hidden="true">
                  {mantelParticipants.map(renderMantelStocking)}
                </div>
              )}
              {renderObject("fireplace")}
              {renderObject("gifts")}
            </div>
            <div className="winter-room__floor-layer" style={{ insetBlockStart: `${(map.sceneHeight / mapHeight) * 100}%` }}>
              <LowerFloor map={map} />
            </div>
            <div
              className="winter-room__hero"
              style={{
                inlineSize: `${(TILE / mapWidth) * 100}%`,
                blockSize: `${(12 / mapHeight) * 100}%`,
                transform: `translate(${hero.x * 100}%, ${((hero.y * TILE - 4) / 12) * 100}%)`,
              }}
            >
              <Hero
                facing={hero.facing}
                walking={walking}
                stride={current.stride}
                tint={stockingColors[Math.max(0, myIndex) % stockingColors.length]!}
              />
            </div>
          </div>
        </div>

        <div className="winter-room__controls">
          <div className="winter-room__pad" role="group" aria-label="방향 패드">
            {PAD.map(([direction, label]) => (
              <button
                key={direction}
                type="button"
                className={`winter-room__pad-button winter-room__pad-button--${direction}`}
                aria-label={label}
                tabIndex={-1}
                onPointerDown={(event) => {
                  if (!event.isPrimary || event.button !== 0) return;
                  // 누르는 동안 초점을 옮기지 않고(살펴보기 버튼에 그대로 둔다) 손을 뗄 때까지 걷는다.
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  pointerPressed.current = true;
                  press(direction);
                }}
                onPointerUp={() => release(direction)}
                onPointerCancel={() => release(direction)}
                onLostPointerCapture={() => release(direction)}
                onContextMenu={(event) => event.preventDefault()}
                onClick={() => {
                  // 화면 읽기 프로그램의 두 번 탭처럼 포인터 없이 온 누르기는 한 번 걷는다.
                  if (!pointerPressed.current) walk(direction);
                  pointerPressed.current = false;
                }}
              >
                <span className="winter-room__pad-arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
          <button
            type="button"
            className="winter-room__examine"
            aria-label={targetName ? `살펴보기: ${targetName}` : "살펴보기"}
            onClick={(event) => {
              // 터치로 눌러도 초점을 여기에 두어, 연 대화창과 화면이 닫히면 이 버튼으로 돌아온다.
              event.currentTarget.focus({ preventScroll: true });
              if (target) interact(target);
            }}
          >
            <span className="winter-room__examine-key" aria-hidden="true">A</span>
            <span className="winter-room__examine-caption" aria-hidden="true">살펴보기</span>
          </button>
          <p className="visually-hidden" aria-live="polite">{targetName ? `${targetName} 앞` : ""}</p>
        </div>

        {participants.length > mantelCount && (
          <div className="winter-room__more-stockings" role="group" aria-label="더 걸린 양말">
            {participants.slice(mantelCount).map((participant, index) => renderMoreStocking(participant, mantelCount + index))}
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
