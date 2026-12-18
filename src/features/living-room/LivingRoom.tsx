import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { colorOf, colorsFor, type HeroColor } from "../../../shared/hero-colors";
import { ROOM_PARTICIPANT_LIMIT } from "../../../shared/rooms";
import { Hero } from "./game/Hero";
import {
  camera, createRoomMap, facingTarget, FIXTURES, fixtureDepth, heroDepth, MAP_SIZE, pathTo, SPAWN, step, TILE, VIEW, YARD,
  type Direction, type Hero as Standing, type MapObject, type Rect, type Target,
} from "./game/room-map";
import { Footprint, RoomTiles, SLOTS, Snowfall, YardTiles, type MapStocking } from "./game/RoomTiles";
import { useControlsGuide } from "./useControlsGuide";
import { useRoomMotion } from "./useRoomMotion";
import { Wardrobe } from "./Wardrobe";
import "./living-room.css";

// 대화창으로 살펴보는 물건(액자는 사진 화면을 연다). 선물은 RoomScreen이 준 문장이 있으면 그것을 쓴다.
const objects = {
  window: { title: "창문", description: "창 너머로 눈 덮인 나무와 작은 달이 보인다." },
  tree: { title: "트리", description: "초록 가지 사이로 작은 장식들이 반짝인다." },
  fireplace: { title: "벽난로", description: "장작이 타닥타닥 타고 있다. 손을 가까이 대니 따뜻하다." },
  gifts: { title: "선물", description: "트리 아래에 리본을 두른 선물 자리가 있다." },
  plant: { title: "화분", description: "잎이 반들반들한 화분이다. 한겨울에도 초록빛이 그대로다." },
  wardrobe: { title: "옷장", description: "모자와 목도리를 넣어 둔 옷장이다." },
  armchair: { title: "안락의자", description: "푹신한 안락의자다. 한번 앉으면 일어나기 싫어질 것 같다." },
  sofa: { title: "소파", description: "벽난로 쪽을 바라보는 소파다. 쿠션에 아직 온기가 남아 있다." },
  sideTable: { title: "스탠드", description: "작은 탁자 위 스탠드가 노란 불빛을 둥글게 비춘다." },
  logs: { title: "장작 바구니", description: "마른 장작이 가득 담겨 있다. 오늘 밤 불이 꺼질 걱정은 없겠다." },
  // 앞마당(#118). 대문은 방을 나갈지 묻는다.
  woodpile: { title: "장작더미", description: "처마 밑에 장작이 차곡차곡 쌓여 있다. 맨 위에 눈이 소복하다." },
  snowman: { title: "눈사람", description: "누군가 만들어 둔 눈사람이다. 붉은 목도리가 제법 잘 어울린다." },
  lamp: { title: "가로등", description: "노란 불빛 아래로 눈송이가 반짝이며 내려앉는다." },
  mailbox: { title: "우체통", description: "빨간 우체통 위에 눈이 얹혀 있다. 카드는 거실의 양말에 넣으면 된다." },
  gate: { title: "대문", description: "대문 너머로 눈 덮인 골목이 이어진다. 이제 방을 나갈까?" },
} as const satisfies Record<Exclude<MapObject, "photo" | Passage>, { title: string; description: string }>;
// 거실과 마당을 잇는 문. A를 누르면 창 없이 다른 지도의 문 앞에 서고 알림이 어디에 왔는지 읽는다.
type Place = "room" | "yard";
type Passage = "exit" | "door";
const PASSAGES = {
  exit: { title: "밖으로", to: "yard" },
  door: { title: "현관문", to: "room" },
} as const satisfies Record<Passage, { title: string; to: Place }>;
const isPassage = (object: MapObject): object is Passage => object in PASSAGES;
// 마당에 있는 동안 제목(과 그 제목을 이름으로 쓰는 거실 영역)은 마당 이름이다. 문서 제목은 그대로 둔다.
const YARD_TITLE = "눈 내리는 마당";
const ARRIVALS = {
  yard: { hero: YARD.spawn, notice: "마당으로 나왔어요" },
  room: { hero: SPAWN, notice: "거실로 들어왔어요" },
} as const;

type DialogObject = keyof typeof objects;
type Selection = { object: DialogObject } | { participantId: string };
// 바로가기 목록에서 내 양말 다음에 오는 물건 순서. 친구 양말은 벽난로 뒤에 온다.
const WALL_OBJECTS = ["window", "photo", "fireplace"] as const satisfies readonly MapObject[];
const FLOOR_OBJECTS = ["tree", "gifts", "plant", "wardrobe", "armchair", "sofa", "sideTable", "logs", "exit"] as const satisfies readonly MapObject[];
// 마당의 바로가기 목록은 현관문부터 대문까지 위에서 아래 순서다.
const YARD_OBJECTS = ["door", "woodpile", "snowman", "lamp", "mailbox", "gate"] as const satisfies readonly MapObject[];
// 발자국이 보이는 시간(CSS yard-print와 같다). 개수가 아니라 시간으로 지운다. 바로가기로 먼 길을 한 번에 옮겨도(동작 줄이기)
// 4초가 안 된 발자국은 남기고, 새 걸음을 남길 때 이 시간이 지난 것만 지운다.
const PRINT_MS = 4000;
// 마당에서는 아래 안내가 거실 물건(트리 등)을 가리키지 않고, 거실로 돌아가는 길을 알려 준다. 거실로 들어오면 원래 안내로 돌아간다.
const YARD_HINT = "현관문 앞에서 A를 누르면 거실로 들어가요.";
// 바로가기의 목적지. 양말은 선반 칸이 아니라 사람으로 기억해, 걷는 중 참여자가 바뀌어도 같은 사람의 양말로 간다.
type Destination = { kind: "object"; object: MapObject } | { kind: "stocking"; participantId: string };
// 캐릭터를 움직이는 것: 패드나 방향키를 누르고 있거나, 바로가기로 고른 물건까지 저절로 걷는 중이다.
type Motion = { kind: "held"; direction: Direction; timer: number } | { kind: "auto"; timer: number };
// 저절로 걷는 동안 A가 대신 보이는 글. 지나가는 물건은 열지 않는다.
const EN_ROUTE = "이동 중…";

export type LivingRoomParticipant = {
  id: string;
  name: string;
  // 옷장에서 고른 색. null이면 선반 순서의 기본 색이다.
  color: HeroColor | null;
};

export type LivingRoomProps = {
  name: string;
  participants: readonly LivingRoomParticipant[];
  currentParticipantId: string;
  onReadCards?: (participantId: string) => void;
  onWriteCard?: (participantId: string) => void;
  // 옷장에서 고른 색을 내 색으로 저장한다(null이면 기본 색으로 되돌린다). 실패하면 reject해 옷장 창에 알린다.
  onSaveColor?: (color: HeroColor | null) => Promise<void>;
  // 트리 그림 위에 겹쳐 그릴 장식(#8)과, 트리 대화창의 "장식 달기" 동작.
  treeDecorations?: ReactNode;
  onDecorateTree?: () => void;
  // 트리 아래 선물 자리(#25): 그림 위에 놓인 상자와, 선물 이름표·대화창의 문장과 동작.
  giftBoxes?: ReactNode;
  // 액자 그림과, 캐릭터가 액자 앞에서 살펴보기를 누를 때 여는 동작.
  photoFrame?: ReactNode;
  onOpenPhoto?: () => void;
  // 마당 대문 앞에서 A로 연 창에서 "나가기"를 고르면 부른다.
  onLeave?: () => void;
  gifts?: { label: string; description: string; actions: readonly RoomAction[] };
  // 제목 줄 오른쪽(없으면 참여자 수)과 제목 아래 방 메뉴(#33).
  titleAside?: ReactNode;
  titleRef?: RefObject<HTMLHeadingElement | null>;
  menu?: ReactNode;
  hint?: string;
  // 처음 입장 환영창이 떠 있는 동안에는 조작 안내를 미뤘다가 환영창을 닫으면 보여 준다.
  guideOnHold?: boolean;
};

export type RoomAction = { label: string; onSelect: () => void };

// 한 칸 걷는 시간. 누르고 있으면 이 간격으로 계속 걷는다.
const STEP_MS = 150;

const PAD: ReadonlyArray<readonly [Direction, string]> = [
  ["up", "위로 걷기"],
  ["left", "왼쪽으로 걷기"],
  ["right", "오른쪽으로 걷기"],
  ["down", "아래로 걷기"],
];
// 방향키는 key로, WASD는 한글 입력 상태에서도 같은 자리의 키가 되도록 code로 읽는다.
const KEY_DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
};
const directionOf = (event: KeyboardEvent) => KEY_DIRECTIONS[event.key] ?? KEY_DIRECTIONS[event.code];

// 대화창이나 열린 화면(모두 <dialog>)이 떠 있는 동안에는 걷지 않는다.
const dialogOpen = () => document.querySelector("dialog[open]") !== null;
// 글을 쓰는 칸에서는 키를 가로채지 않는다.
const isTextEntry = (element: Element | null) =>
  element instanceof HTMLElement && (element.isContentEditable || element.closest("input, textarea, select") !== null);
// 초점이 버튼·링크에 있으면 Space·Enter는 그 버튼을 누른다(살펴보기 버튼이면 그 버튼이 한 번만 연다).
const isActivatable = (element: Element | null) => element?.closest("button, a[href], summary, [role='button'], [role='link']") != null;
const isAKey = (event: KeyboardEvent) => event.key === " " || event.key === "Enter";

// 거실 지도 픽셀 사각형을 지도 층 안의 비율 자리로. depth를 주면 그 줄의 물건과 같은 앞뒤에 놓인다.
function slotStyle({ x, y, width, height }: Rect, depth?: number): CSSProperties {
  return {
    zIndex: depth,
    left: `${(x / MAP_SIZE.width) * 100}%`,
    top: `${(y / MAP_SIZE.height) * 100}%`,
    width: `${(width / MAP_SIZE.width) * 100}%`,
    height: `${(height / MAP_SIZE.height) * 100}%`,
  };
}

export function LivingRoom({
  name,
  participants,
  currentParticipantId,
  onReadCards,
  onWriteCard,
  onSaveColor,
  treeDecorations,
  onDecorateTree,
  giftBoxes,
  photoFrame,
  onOpenPhoto,
  onLeave,
  gifts,
  titleAside,
  titleRef,
  menu,
  hint = "패드로 걷고, 물건 앞에서 A를 눌러 살펴보세요.",
  guideOnHold = false,
}: LivingRoomProps) {
  const titleId = useId();
  const dialogTitleId = useId();
  const dialogDescriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const examineButton = useRef<HTMLButtonElement>(null);
  const guideDialog = useRef<HTMLDialogElement>(null);
  const gotoDialog = useRef<HTMLDialogElement>(null);
  const gotoButton = useRef<HTMLButtonElement>(null);
  const gotoTitleId = useId();
  // 물건을 고르지 않고 닫은 목록은 초점을 여는 버튼으로 돌려준다. 고르면 초점은 A로 간다.
  const gotoReturn = useRef(true);
  const guideTitleId = useId();
  const guideDescriptionId = useId();
  const guide = useControlsGuide();
  const guideOpen = !guide.seen && !guideOnHold;
  const [selection, setSelection] = useState<Selection | null>(null);
  // 옷장 창이 열려 있는지와, 그 창에서 미리 입혀 본 색(입기 전).
  const [wardrobeOpen, setWardrobeOpen] = useState(false);
  // 옷장에서 미리 입혀 본 견본. "default"는 기본 색 칸이고, 색은 그릴 때마다 지금 선반 자리로 계산한다.
  const [preview, setPreview] = useState<HeroColor | "default" | null>(null);
  const motion = useRoomMotion();
  // 선반에는 양말을 6개까지 건다. 정원이 생기기 전에 6명을 넘은 방의 나머지 양말은 벽난로 대화창에서 고른다.
  const mantelParticipants = participants.slice(0, ROOM_PARTICIPANT_LIMIT);
  const extraParticipants = participants.slice(ROOM_PARTICIPANT_LIMIT);
  const stockingCount = mantelParticipants.length;
  const myIndex = mantelParticipants.findIndex(({ id }) => id === currentParticipantId);
  // 3초마다 다시 읽은 참여자 목록이 새 배열이어도 양말 색이 같으면 지도 그림을 다시 그리지 않는다.
  const stockingKey = mantelParticipants.map(({ id }) => `${id}:${colorsFor(participants, id)!.worn}`).join();
  const stockings = useMemo(
    () => mantelParticipants.map(({ id }, index): MapStocking => ({ id, color: colorsFor(participants, id)!.worn, own: index === myIndex })),
    [stockingKey, myIndex],
  );
  // 기본 색은 선반 칸이 아니라 전체 참여자 순서의 자리로 정한다(6명을 넘은 방의 장식 색과 같게).
  const mine = colorsFor(participants, currentParticipantId);
  const fallback = mine?.fallback ?? colorOf(null, 0);
  const worn = mine?.worn ?? fallback;
  const maps = useMemo(() => ({ room: createRoomMap(stockingCount), yard: YARD }), [stockingCount]);
  // 지금 있는 곳(거실·마당)과 자리. 저장하지 않아 다시 들어오면 거실 매트에서 시작한다.
  const [walker, setWalker] = useState<{ place: Place; hero: Standing; stride: number }>({ place: "room", hero: SPAWN, stride: 0 });
  const map = maps[walker.place];
  const latest = useRef({ maps, map, walker, reduced: motion.reduced, mantel: mantelParticipants });
  // 마당에서 걸어 나온 칸의 발자국. 저장하지 않는다.
  const [prints, setPrints] = useState<ReadonlyArray<{ id: number; x: number; y: number; facing: Direction; at: number }>>([]);
  const printCount = useRef(0);
  const mapLayer = useRef<HTMLDivElement>(null);
  const heroLayer = useRef<HTMLDivElement>(null);
  const [walking, setWalking] = useState(false);
  const walkTimer = useRef(0);
  const moving = useRef<Motion | null>(null);
  // 화면에 그리는 저절로 걷기 여부. moving과 함께 setMotion으로만 바꾼다.
  const [enRoute, setEnRoute] = useState(false);
  // 화면 읽기 알림. text가 null이면 마주 본 물건(`<이름> 앞`)을 읽는다. count는 같은 문장을 다시 읽게 하는 데 쓴다.
  const [notice, setNotice] = useState<{ text: string | null; count: number }>({ text: null, count: 0 });
  // 이번 누르기에서 이미 "막혔어요"를 알렸는지. 누르고 있는 동안 막힌 벽에 대고 계속 알리지 않는다.
  const blockedSaid = useRef(false);
  // 포인터로 누르고 있는 패드 버튼. 그 누르기에 따라오는 click은 더 걷지 않는다.
  const padPress = useRef<{ pointerId: number; button: HTMLElement } | null>(null);
  // 지금 누르고 있는 A 키(Space·Enter)들과, 누르고 있는 동안 A가 창이나 화면을 연 키들. 연 키는 저마다 떼기 전까지 자동 반복과
  // 떼는 순간의 누르기가 새로 열린 창 안의 버튼(장식 달기·닫기 등)을 누르지 않게 막는다. 다시 누르면 평소대로 눌린다.
  // pressedOn: 키를 처음 누를 때 초점이 있던 곳. 누른 채 초점이 옮겨 가면(창 안 닫기를 눌러 A로 돌아오는 등) 자동 반복이
  // 새로 초점을 받은 버튼(A)을 누르지 않게 막는다.
  const aKeys = useRef({ held: new Set<string>(), opened: new Set<string>(), pressedOn: new Map<string, Element | null>() });
  const { hero, place } = walker;
  const view = camera(hero, map);
  const target = facingTarget(hero, map);
  latest.current = { maps, map, walker, reduced: motion.reduced, mantel: mantelParticipants };
  const targetName = target ? nameOf(target) : null;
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
      ? selection.object === "gifts" && gifts
        ? { title: objects.gifts.title, description: gifts.description }
        : selection.object === "fireplace" && extraParticipants.length
          ? { title: objects.fireplace.title, description: `${objects.fireplace.description} 선반에 다 걸지 못한 양말 ${extraParticipants.length}개가 벽난로 옆에 놓여 있다.` }
          : objects[selection.object]
      : undefined;
  const hasDetails = Boolean(details);
  const treeAction = selection && "object" in selection && selection.object === "tree" ? onDecorateTree : undefined;
  const selectedObject = selection && "object" in selection ? selection.object : undefined;
  const objectActions: readonly RoomAction[] = selectedObject === "gifts"
    ? gifts?.actions ?? []
    : selectedObject === "gate" && onLeave
      ? [{ label: "나가기", onSelect: onLeave }]
      : selectedObject === "fireplace"
        ? extraParticipants.map((participant) => ({ label: stockingName(participant), onSelect: () => openStocking(participant) }))
        : [];
  const interactRef = useRef(interact);
  interactRef.current = interact;

  // 제자리에서 마주 본 양말의 주인이 바뀌면(참여자가 나가 양말이 한 칸씩 당겨지는 등) 새 주인을 알린다.
  // 도착 알림이나 앞서 들은 이름만 믿고 A를 눌러 다른 사람의 양말을 여는 일이 없게 한다. A의 이름도 같은 화면에서 함께 바뀐다.
  const facedOwner = target?.kind === "stocking" ? mantelParticipants[target.slot]?.id ?? null : null;
  const facedRef = useRef({ x: hero.x, y: hero.y, facing: hero.facing, owner: facedOwner });
  useEffect(() => {
    const previous = facedRef.current;
    facedRef.current = { x: hero.x, y: hero.y, facing: hero.facing, owner: facedOwner };
    const samePlace = previous.x === hero.x && previous.y === hero.y && previous.facing === hero.facing;
    if (!samePlace || previous.owner === facedOwner || moving.current?.kind === "auto") return;
    if (!facedOwner) announce("앞에 있던 양말이 없어졌어요");
    else if (previous.owner) announce(`양말 주인이 바뀌었어요. 지금 앞은 ${targetName}`);
    // 빈 칸이 다음 새로고침에 다른 사람의 양말로 채워지면 "없어졌어요"가 남지 않게 지금 앞의 양말을 알린다.
    else if (target?.kind === "stocking") announce(`지금 앞은 ${targetName}`);
  }, [hero.x, hero.y, hero.facing, facedOwner]);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (selection && hasDetails && !panel.open) {
      // 나가기는 방을 떠나는 동작이라 처음 초점을 덜 파괴적인 닫기에 둔다(WAI-ARIA APG 대화창 패턴).
      // Enter·Space를 한 번 더 눌러도 방에 남는다. 다른 대화창은 첫 동작 버튼에 초점이 간다.
      // 연 뒤에 옮기면 그 사이 나가기가 잠깐 초점을 받으므로, 열기 전에 닫기를 autofocus로 지정해 열 때 바로 닫기로 가게 한다.
      // React의 autoFocus는 속성을 남기지 않고 처음 그릴 때만 초점을 주므로 속성을 직접 단다.
      closeButton.current?.toggleAttribute("autofocus", "object" in selection && selection.object === "gate");
      panel.showModal();
    }
    if (!hasDetails && panel.open) panel.close();
  }, [selection, hasDetails]);

  // 거실과 마당 사이를 오갈 때는 지도와 캐릭터를 미끄러지듯 옮기지 않고 바로 바꾼다. 화면을 그리기 전에 옮김 없이 새 자리를 한 번
  // 계산해 두면, 옮김을 되살려도 바뀐 값이 없어 움직이지 않는다.
  useLayoutEffect(() => {
    const layers = [mapLayer.current, heroLayer.current];
    for (const layer of layers) layer?.style.setProperty("transition", "none");
    mapLayer.current?.getBoundingClientRect();
    for (const layer of layers) layer?.style.removeProperty("transition");
  }, [place]);

  useLayoutEffect(() => {
    const panel = guideDialog.current;
    if (guideOpen && panel && !panel.open) panel.showModal();
  }, [guideOpen]);

  // 키보드는 페이지 어디서나 받는다(먼저 누를 필요 없음). 방향키·WASD는 걷기, Space·Enter는 A(살펴보기)다.
  // 대화창이 열려 있거나 글 칸에 초점이 있으면 가로채지 않고, Esc(B)는 열린 대화창이 스스로 닫는다.
  useEffect(() => {
    function guardDown(event: KeyboardEvent) {
      if (!isAKey(event)) return;
      const keys = aKeys.current;
      if (!event.repeat) {
        keys.held.add(event.key);
        keys.opened.delete(event.key);
        keys.pressedOn.set(event.key, document.activeElement);
      } else if (keys.opened.has(event.key) || keys.pressedOn.get(event.key) !== document.activeElement) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    function guardUp(event: KeyboardEvent) {
      const keys = aKeys.current;
      keys.held.delete(event.key);
      keys.pressedOn.delete(event.key);
      if (!keys.opened.delete(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
    }
    function keyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (dialogOpen() || isTextEntry(document.activeElement)) return;
      const direction = directionOf(event);
      if (direction) {
        event.preventDefault();
        if (!event.repeat) press(direction);
        return;
      }
      if (event.key === "Escape") {
        release();
        return;
      }
      if (event.key !== " " && event.key !== "Enter") return;
      if (isActivatable(document.activeElement)) return;
      event.preventDefault();
      // 화면을 다시 그리기 전에 걸은 걸음까지 반영하도록, 그린 값이 아니라 지금 자리에서 마주 본 물건을 고른다.
      const { map, walker } = latest.current;
      const target = facingTarget(walker.hero, map);
      if (event.repeat || !target || moving.current?.kind === "auto") return;
      // A 버튼을 누른 것과 같이 초점을 A에 두어, 연 대화창이나 화면이 닫히면 A로 돌아온다.
      examineButton.current?.focus({ preventScroll: true });
      interactRef.current(target);
    }
    function keyUp(event: KeyboardEvent) {
      const direction = directionOf(event);
      if (direction) release(direction);
    }
    // 창이 초점을 잃으면 keyup을 못 받을 수 있어 걷기와 누르고 있는 키는 잊는다. A가 연 키는 남겨, 초점이 돌아와서도
    // 누르고 있던 그 키의 자동 반복을 막는다. 그 키를 떼거나 새로 누르면 풀린다.
    const stop = () => {
      release();
      aKeys.current.held.clear();
    };
    addEventListener("keydown", guardDown, true);
    addEventListener("keyup", guardUp, true);
    addEventListener("keydown", keyDown);
    addEventListener("keyup", keyUp);
    addEventListener("blur", stop);
    return () => {
      removeEventListener("keydown", guardDown, true);
      removeEventListener("keyup", guardUp, true);
      removeEventListener("keydown", keyDown);
      removeEventListener("keyup", keyUp);
      removeEventListener("blur", stop);
      stop();
      window.clearTimeout(walkTimer.current);
    };
  }, []);

  // 취소되거나, 붙잡기를 잃고 패드 밖이나 브라우저 밖에서 끝난 패드 누르기에는 click이 따라오지 않는다. 다음에 포인터 없이 온
  // 누르기를 같은 누르기로 보지 않게 잊는다. lostpointercapture는 평소 click 직전에도 오므로 끝난 자리로 정한다.
  useEffect(() => {
    function ended(event: PointerEvent) {
      const press = padPress.current;
      if (press?.pointerId !== event.pointerId) return;
      if (event.type === "pointercancel" || !press.button.contains(event.target as Node)) padPress.current = null;
    }
    const forget = () => {
      padPress.current = null;
    };
    addEventListener("pointerup", ended, true);
    addEventListener("pointercancel", ended, true);
    addEventListener("blur", forget);
    document.addEventListener("visibilitychange", forget);
    return () => {
      removeEventListener("pointerup", ended, true);
      removeEventListener("pointercancel", ended, true);
      removeEventListener("blur", forget);
      document.removeEventListener("visibilitychange", forget);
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
    if (isPassage(target.object)) return PASSAGES[target.object].title;
    return objects[target.object].title;
  }

  // 친구 양말은 카드 쓰기를 바로 열고, 내 양말은 받은 카드로 가는 대화창을 연다.
  function openStocking(participant: LivingRoomParticipant) {
    if (participant.id !== currentParticipantId && onWriteCard) onWriteCard(participant.id);
    else setSelection({ participantId: participant.id });
  }

  // 캐릭터가 마주 본 물건의 대화창이나 화면을 연다.
  function interact(target: Target) {
    release();
    for (const key of aKeys.current.held) aKeys.current.opened.add(key);
    if (target.kind === "stocking") {
      const participant = mantelParticipants[target.slot];
      if (participant) openStocking(participant);
      return;
    }
    if (target.object === "photo") onOpenPhoto?.();
    else if (target.object === "wardrobe" && onSaveColor) setWardrobeOpen(true);
    else if (isPassage(target.object)) travel(PASSAGES[target.object].to);
    else setSelection({ object: target.object });
  }

  // 거실 매트에서 마당의 현관문 앞으로, 마당의 현관문에서 거실 매트로 간다. 남은 발자국은 지운다.
  function travel(to: Place) {
    // 걷던 걸음의 자세 타이머가 남아 있으면 건너간 지도에서도 걷는 자세로 그려지므로 서 있는 자세로 되돌린다.
    window.clearTimeout(walkTimer.current);
    setWalking(false);
    const { maps, walker } = latest.current;
    const updated = { place: to, hero: ARRIVALS[to].hero, stride: walker.stride };
    latest.current = { ...latest.current, map: maps[to], walker: updated };
    setWalker(updated);
    setPrints([]);
    announce(ARRIVALS[to].notice);
  }

  function announce(text: string) {
    setNotice(({ count }) => ({ text, count: count + 1 }));
  }

  // 바로가기 목록 순서: 내 양말, 벽의 물건, 친구 양말, 바닥의 물건(트리·선물·화분·옷장·안락의자·소파·스탠드·장작 바구니)과 나가는 곳.
  // 마당에서는 마당의 물건만 현관문부터 대문까지 보인다.
  function destinations(): Array<{ destination: Destination; name: string; own?: true }> {
    const stocking = (participant: LivingRoomParticipant) => ({
      destination: { kind: "stocking", participantId: participant.id } as const,
      name: stockingName(participant),
      own: participant.id === currentParticipantId || undefined,
    });
    const object = (object: MapObject) => ({ destination: { kind: "object", object } as const, name: nameOf({ kind: "object", object }) });
    if (place === "yard") return YARD_OBJECTS.map(object);
    return [
      ...mantelParticipants.filter(({ id }) => id === currentParticipantId).map(stocking),
      ...WALL_OBJECTS.map(object),
      ...mantelParticipants.filter(({ id }) => id !== currentParticipantId).map(stocking),
      ...FLOOR_OBJECTS.map(object),
    ];
  }

  function openGoto() {
    release();
    gotoReturn.current = true;
    gotoDialog.current?.showModal();
  }

  // 고른 물건 앞까지 한 칸씩 걷고 그 물건을 바라본다(동작 줄이기면 바로 옮긴다). 열지는 않는다. 여는 것은 A다.
  // 걸음마다 지금 지도와 참여자로 길을 새로 잡으므로, 걷는 중 양말 칸이 바뀌면 바뀐 칸으로 가고 그 사람이 나가면 멈춘다.
  function goTo(destination: Destination, name: string) {
    gotoReturn.current = false;
    for (const key of aKeys.current.held) aKeys.current.opened.add(key);
    gotoDialog.current?.close();
    examineButton.current?.focus({ preventScroll: true });
    release();
    const arrived = `${name} 앞에 도착`;
    const plan = (): Direction[] | null => {
      const { map, walker, mantel } = latest.current;
      const slot = destination.kind === "stocking" ? mantel.findIndex(({ id }) => id === destination.participantId) : -1;
      const target: Target | null = destination.kind === "object" ? destination : slot < 0 ? null : { kind: "stocking", slot };
      return target && pathTo(map, walker.hero, target);
    };
    const finish = (presses: Direction[] | null) => {
      release();
      announce(presses ? arrived : `${name}을 찾을 수 없어요`);
    };
    if (latest.current.reduced) {
      const presses = plan();
      for (const direction of presses ?? []) walk(direction);
      finish(presses);
      return;
    }
    const advance = () => {
      const presses = plan();
      if (presses?.length) walk(presses[0]!);
      else finish(presses);
    };
    announce("");
    setMotion({ kind: "auto", timer: window.setInterval(advance, STEP_MS) });
    advance();
  }

  function setMotion(next: Motion | null) {
    moving.current = next;
    setEnRoute(next?.kind === "auto");
  }

  function walk(direction: Direction) {
    if (dialogOpen()) {
      release();
      return;
    }
    const { map, walker, reduced } = latest.current;
    const next = step(walker.hero, direction, map);
    if (next === walker.hero) {
      if (!blockedSaid.current) announce("막혔어요");
      blockedSaid.current = true;
      return;
    }
    if (moving.current?.kind !== "auto") setNotice((current) => (current.text === null ? current : { ...current, text: null }));
    const moved = next.x !== walker.hero.x || next.y !== walker.hero.y;
    const updated = { ...walker, hero: next, stride: walker.stride + (moved ? 1 : 0) };
    latest.current = { ...latest.current, walker: updated };
    setWalker(updated);
    if (moved && walker.place === "yard") {
      const at = performance.now();
      const print = { id: ++printCount.current, x: walker.hero.x, y: walker.hero.y, facing: direction, at };
      setPrints((list) => [...list.filter((old) => at - old.at < PRINT_MS), print]);
    }
    if (!moved || reduced) return;
    setWalking(true);
    window.clearTimeout(walkTimer.current);
    walkTimer.current = window.setTimeout(() => setWalking(false), STEP_MS);
  }

  // 패드·방향키를 새로 누를 때마다 부른다. 저절로 걷던 중이면 멈춘다.
  function press(direction: Direction) {
    release();
    blockedSaid.current = false;
    walk(direction);
    setMotion({ kind: "held", direction, timer: window.setInterval(() => walk(direction), STEP_MS) });
  }

  // direction을 주면 그 방향을 누르고 있을 때만 멈춘다(그 키나 패드를 뗐을 때). 주지 않으면 저절로 걷기까지 무엇이든 멈춘다.
  function release(direction?: Direction) {
    const current = moving.current;
    if (!current || (direction && (current.kind !== "held" || current.direction !== direction))) return;
    window.clearInterval(current.timer);
    setMotion(null);
  }

  return (
    <section className="winter-room" aria-labelledby={titleId}>
      <div className="winter-room__frame">
        <header className="winter-room__header">
          <p className="winter-room__brand">타닥타닥</p>
          <div className="winter-room__title-row">
            <h1 id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined}>{place === "yard" ? YARD_TITLE : name}</h1>
            {titleAside ?? <p>참여자 {participants.length}명</p>}
          </div>
          {menu}
        </header>

        {/* 화면은 지도의 10×9칸만큼을 보여 주고, 지도는 캐릭터를 따라 칸 단위로 움직인다. 그림 속 물건은 누를 수 없다. */}
        {/* 마당에 있는 동안에도 거실 그림(액자 사진 등)은 그린 채로 숨겨 둔다. 돌아오면 다시 받지 않고 그대로 보인다. */}
        <div className="winter-room__viewport" data-map={place} data-instant={motion.reduced || undefined}>
          <div
            ref={mapLayer}
            className="winter-room__map"
            style={{
              inlineSize: `${(map.size.width / VIEW.width) * 100}%`,
              aspectRatio: `${map.size.width} / ${map.size.height}`,
              transform: `translate(${(-view.x / map.size.width) * 100}%, ${(-view.y / map.size.height) * 100}%)`,
            }}
          >
            <div className="winter-room__scene" hidden={place !== "room"}>
              <RoomTiles stockings={stockings} motion={motion.paused ? "paused" : "running"} />
              <div className="winter-room__slot winter-room__slot--photo" style={slotStyle(SLOTS.photo)}>{photoFrame}</div>
              <div className="winter-room__slot" style={slotStyle(SLOTS.decorations, fixtureDepth(FIXTURES.tree))}>{treeDecorations}</div>
              <div className="winter-room__slot" style={slotStyle(SLOTS.gifts, fixtureDepth(FIXTURES.gifts))}>{giftBoxes}</div>
            </div>
            {place === "yard" && (
              <>
                <YardTiles />
                {prints.map(({ id, x, y, facing }) => (
                  <div
                    key={id}
                    className="winter-room__print"
                    style={{
                      inlineSize: `${(TILE / map.size.width) * 100}%`,
                      blockSize: `${(TILE / map.size.height) * 100}%`,
                      transform: `translate(${x * 100}%, ${y * 100}%)`,
                    }}
                  >
                    <Footprint facing={facing} />
                  </div>
                ))}
              </>
            )}
            <div
              ref={heroLayer}
              className="winter-room__hero"
              data-tile={`${hero.x},${hero.y}`}
              data-facing={hero.facing}
              style={{
                inlineSize: `${(TILE / map.size.width) * 100}%`,
                blockSize: `${((TILE * 1.5) / map.size.height) * 100}%`,
                transform: `translate(${hero.x * 100}%, ${((hero.y * TILE - TILE / 2) / (TILE * 1.5)) * 100}%)`,
                zIndex: heroDepth(hero),
              }}
            >
              <Hero facing={hero.facing} walking={walking} stride={walker.stride} color={preview === "default" ? fallback : preview ?? worn} />
            </div>
          </div>
          {place === "yard" && <Snowfall motion={motion.paused ? "paused" : "running"} />}
          {targetName && !enRoute && (
            // 캐릭터가 화면 아래쪽 절반에 있으면 글상자를 위로 올려 캐릭터를 가리지 않는다.
            <p className="winter-room__textbox" data-place={hero.y * TILE + TILE / 2 - view.y > VIEW.height / 2 ? "top" : undefined} aria-hidden="true">
              <span className="winter-room__textbox-name">{targetName}</span>
              <span className="winter-room__textbox-key">A</span>
            </p>
          )}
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
                  // 누르는 동안 초점을 옮기지 않고 손을 뗄 때까지 걷는다.
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  padPress.current = { pointerId: event.pointerId, button: event.currentTarget };
                  press(direction);
                }}
                onPointerUp={() => release(direction)}
                onPointerCancel={() => release(direction)}
                onLostPointerCapture={() => release(direction)}
                onContextMenu={(event) => event.preventDefault()}
                onClick={() => {
                  // 화면 읽기 프로그램의 두 번 탭처럼 포인터 없이 온 누르기는 한 번 걷는다.
                  if (!padPress.current) {
                    release();
                    blockedSaid.current = false;
                    walk(direction);
                  }
                  padPress.current = null;
                }}
              >
                <span className="winter-room__pad-arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
          <div className="winter-room__actions">
            <button
              ref={examineButton}
              type="button"
              className="winter-room__examine"
              aria-disabled={enRoute || undefined}
              onContextMenu={(event) => event.preventDefault()}
              onClick={(event) => {
                // 터치로 눌러도 초점을 여기에 두어, 연 대화창과 화면이 닫히면 이 버튼으로 돌아온다.
                event.currentTarget.focus({ preventScroll: true });
                if (target && moving.current?.kind !== "auto") interact(target);
              }}
            >
              <span className="winter-room__examine-key">A</span>
              <span className="winter-room__examine-caption">
                {enRoute ? EN_ROUTE : `살펴보기${targetName ? ` · ${targetName}` : ""}`}
              </span>
            </button>
            <button ref={gotoButton} type="button" className="winter-room__goto" aria-haspopup="dialog" onClick={openGoto}>
              바로가기
            </button>
          </div>
          {/* 같은 문장을 이어서 알릴 때(막힌 벽에 다시 누르기 등)는 보이지 않는 글자 하나를 번갈아 붙여 다시 읽게 한다. */}
          <p className="visually-hidden" aria-live="polite">
            {notice.text === null
              ? targetName ? `${targetName} 앞` : ""
              : `${notice.text}${notice.text && notice.count % 2 ? "\u200b" : ""}`}
          </p>
        </div>

        <div className="winter-room__footer">
          <p className="winter-room__hint">{place === "yard" ? YARD_HINT : hint}</p>
          {/* 벽난로 불빛과 창밖 눈(#59), 마당에 내리는 눈(#118)을 함께 멈추고 다시 켠다. 기기의 동작 줄이기가 켜져 있으면 멈춘 채로 둔다. */}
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
          {objectActions.map((action, index) => (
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
            <button ref={closeButton} type="submit">닫기</button>
          </form>
        </div>
      </dialog>

      <dialog
        ref={gotoDialog}
        className="winter-room__dialog winter-room__goto-dialog"
        aria-labelledby={gotoTitleId}
        onClose={() => {
          if (gotoReturn.current) gotoButton.current?.focus({ preventScroll: true });
        }}
      >
        <h2 id={gotoTitleId}>바로가기</h2>
        {/* list-style을 없앤 목록은 WebKit(VoiceOver)이 목록으로 읽지 않으므로 역할을 적는다. */}
        <ul className="winter-room__goto-list" role="list">
          {destinations().map(({ destination, name, own }) => (
            <li key={JSON.stringify(destination)}>
              <button type="button" data-own={own} onClick={() => goTo(destination, name)}>
                {name}
              </button>
            </li>
          ))}
        </ul>
        <div className="winter-room__dialog-actions">
          <form method="dialog">
            <button type="submit">닫기</button>
          </form>
        </div>
      </dialog>

      {wardrobeOpen && onSaveColor && (
        <Wardrobe
          saved={participants.find(({ id }) => id === currentParticipantId)?.color ?? null}
          fallback={fallback}
          onPreview={setPreview}
          onSave={onSaveColor}
          onClose={() => {
            setWardrobeOpen(false);
            examineButton.current?.focus({ preventScroll: true });
          }}
        />
      )}

      {/* 처음 안내: 휴대폰에서는 패드와 A만 말하고, 키보드 안내는 마우스·트랙패드가 있는 기기에서만 보인다. */}
      {guideOpen && (
        <dialog
          ref={guideDialog}
          className="winter-room__dialog winter-room__guide"
          aria-labelledby={guideTitleId}
          aria-describedby={guideDescriptionId}
          onClose={guide.dismiss}
        >
          <h2 id={guideTitleId}>거실 둘러보는 법</h2>
          <div id={guideDescriptionId}>
            <ul className="winter-room__guide-steps">
              <li>화면 아래 방향 패드를 누르면 걸어요. 누르고 있으면 계속 걸어요.</li>
              <li>물건 앞에 서서 A(살펴보기)를 누르면 살펴볼 수 있어요.</li>
              <li>바로가기에서 물건을 고르면 그 앞까지 걸어가요.</li>
              <li>열린 창은 닫기를 눌러 닫아요.</li>
            </ul>
            <p className="winter-room__guide-keys">키보드로는 방향키나 WASD로 걷고, Space·Enter로 살펴보고, Esc로 닫아요.</p>
          </div>
          <div className="winter-room__dialog-actions">
            <form method="dialog">
              <button type="submit" className="winter-room__card-action">알겠어요</button>
            </form>
          </div>
        </dialog>
      )}
    </section>
  );
}
