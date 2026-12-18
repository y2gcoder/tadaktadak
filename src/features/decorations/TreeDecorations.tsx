import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  clampToTree,
  DECORATION_KINDS,
  DECORATIONS_PER_PARTICIPANT,
  isOnTree,
  TREE_AREA,
  TREE_BOUNDS,
  type Decoration,
  type DecorationKind,
} from "../../../shared/decorations.ts";
import type { HeroColor } from "../../../shared/hero-colors.ts";
import { useOpening } from "../../lib/useOpening.ts";
import winterRoom from "../living-room/assets/winter-room.png";
import { DecorationSprite } from "./DecorationSprite.tsx";
import { KIND_LABELS, MAP_SPRITE_SIZE, MAP_SPRITES, paletteFor, spritePaths } from "./sprites.ts";
import type { NoticeKind, SyncSnapshot } from "./sync.ts";
import { useDecorationSync } from "./useDecorationSync.ts";
import "./decorations.css";

// 거실 그림 크기와, 꾸미기 화면에서 크게 보여 줄 트리 주변 영역(그림 픽셀 단위).
const SCENE = { width: 128, height: 144 } as const;
const CROP = { x: 72, y: 30, width: 56, height: 76 } as const;
// 7×7 원본 픽셀 그림을 거실 좌표 5칸에 담는다. 꾸미기 창도 같은 비율로 확대한다.
const PLACED_SIZE = 5;
const NUDGE_SAVE_MS = 500;
const DRAG_THRESHOLD_PX = 6;

type Participant = { id: string; name: string; color: HeroColor | null };

// RoomScreen이 거실에 연결한다: layer는 거실 그림 위 장식, editor는 꾸미기 대화창, open은 대화창을 연다.
export function useTreeDecorations({
  roomId,
  meId,
  participants,
}: {
  roomId: string;
  meId: string;
  participants: readonly Participant[];
}): { layer: ReactNode; editor: ReactNode; open: () => void } {
  const { sync, snapshot } = useDecorationSync(roomId);
  const editing = useOpening();
  const participantIds = participants.map((p) => p.id);
  const visibleSnapshot = {
    ...snapshot,
    decorations: snapshot.decorations.filter((decoration) => participantIds.includes(decoration.participantId)),
  };

  return {
    layer: <SceneLayer snapshot={visibleSnapshot} participants={participants} />,
    editor: (
      <TreeEditor
        key={editing.opened?.key}
        open={editing.opened !== null}
        onClose={editing.close}
        snapshot={visibleSnapshot}
        meId={meId}
        participants={participants}
        onAdd={(kind, x, y) => void sync.add(kind, x, y, meId)}
        onMove={(id, x, y) => void sync.move(id, x, y)}
        onRemove={(id) => void sync.remove(id)}
        onDismissNotice={() => sync.dismissNotice()}
      />
    ),
    open: () => editing.open(true),
  };
}

// 거실 지도의 트리 위에 장식을 종류마다 다른 5×5 그림(단 사람의 양말 색, 어두운 테두리)으로 그린다. LivingRoom이 트리 자리(TREE_AREA)에 얹는다.
const MAP_HALF = Math.floor(MAP_SPRITE_SIZE / 2);
function SceneLayer({ snapshot, participants }: { snapshot: SyncSnapshot; participants: readonly Participant[] }) {
  return (
    <>
      <svg
        className="tree-decorations"
        viewBox={`${TREE_AREA.x} ${TREE_AREA.y} ${TREE_AREA.width} ${TREE_AREA.height}`}
        shapeRendering="crispEdges"
        aria-hidden="true"
        focusable="false"
        data-count={snapshot.decorations.length}
        data-synced-at={snapshot.lastSyncedAt ?? undefined}
      >
        {snapshot.decorations.map((d) => (
          <g key={d.id} className="tree-decorations__item" data-decoration-id={d.id} data-kind={d.kind}>
            {spritePaths(MAP_SPRITES[d.kind], paletteFor(d.participantId, participants), d.x - MAP_HALF, d.y - MAP_HALF).map(({ fill, d: path }) => (
              <path key={fill} d={path} fill={fill} />
            ))}
          </g>
        ))}
      </svg>
      {snapshot.connection === "retrying" && (
        <p className="tree-decorations__status" role="status">
          장식을 다시 불러오는 중…
        </p>
      )}
    </>
  );
}

function placeStyle(d: { x: number; y: number }, area: { x: number; y: number; width: number; height: number }) {
  return {
    left: `${((d.x + 0.5 - PLACED_SIZE / 2 - area.x) / area.width) * 100}%`,
    top: `${((d.y + 0.5 - PLACED_SIZE / 2 - area.y) / area.height) * 100}%`,
    width: `${(PLACED_SIZE / area.width) * 100}%`,
    height: `${(PLACED_SIZE / area.height) * 100}%`,
  };
}

const NOTICE_TEXT: Record<NoticeKind, string> = {
  decoration_limit: `장식은 한 사람당 최대 ${DECORATIONS_PER_PARTICIPANT}개까지 달 수 있어요. 새 장식을 달려면 내 장식을 먼저 떼어 주세요.`,
  not_owner: "다른 사람이 단 장식은 옮기거나 뗄 수 없어요.",
  gone: "이미 떼어진 장식이에요.",
  off_tree: "트리 위에만 달 수 있어요.",
  unconfirmed: "저장 응답을 받지 못했어요. 서버에 저장된 상태로 다시 맞출게요.",
  conflict: "다른 곳에서 먼저 옮긴 장식이라 옮기지 않았어요. 지금 위치로 다시 맞출게요.",
};

// 키보드로 위치를 고르는 표시의 처음 자리(트리 가운데쯤).
const CURSOR_START = { x: TREE_BOUNDS.apexX, y: 75 } as const;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function describeSpot(p: { x: number; y: number }): string {
  const dx = p.x - TREE_BOUNDS.apexX;
  const side = dx === 0 ? "가운데" : dx < 0 ? `가운데에서 왼쪽 ${-dx}칸` : `가운데에서 오른쪽 ${dx}칸`;
  return `${side}, 꼭대기에서 ${p.y - TREE_BOUNDS.topY}칸 아래`;
}

type Position = { x: number; y: number };
type Drag = Position & { id: string; pointerId: number | null; startX: number; startY: number; moved: boolean; offset: Position };

// 투명한 44px 영역은 서로 겹칠 수 있다. 실제로 눌린 내 버튼들 중 그림 중심이 가장 가까운 것을 고른다.
// 중심까지 거리도 같으면 화면 맨 위의 버튼(선택돼 있으면 그 버튼)이 우선이다.
function nearestOwnButton(event: PointerEvent<HTMLButtonElement>) {
  let nearest = event.currentTarget;
  let distance = Infinity;
  for (const element of document.elementsFromPoint(event.clientX, event.clientY)) {
    if (!(element instanceof HTMLButtonElement) || !element.classList.contains("tree-editor__item--own")) continue;
    const rect = element.getBoundingClientRect();
    const next = Math.hypot(event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
    if (next < distance) {
      nearest = element;
      distance = next;
    }
  }
  return nearest;
}

function TreeEditor({
  open,
  onClose,
  snapshot,
  meId,
  participants,
  onAdd,
  onMove,
  onRemove,
  onDismissNotice,
}: {
  open: boolean;
  onClose: () => void;
  snapshot: SyncSnapshot;
  meId: string;
  participants: readonly Participant[];
  onAdd: (kind: DecorationKind, x: number, y: number) => void;
  onMove: (id: string, x: number, y: number) => void;
  onRemove: (id: string) => void;
  onDismissNotice: () => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const nudge = useRef<{ id: string; at: Position; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [tool, setTool] = useState<DecorationKind | null>("ball");
  const [placingNext, setPlacingNext] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number }>(CURSOR_START);
  const keyboardHelpId = useId();

  const myPalette = paletteFor(meId, participants);
  const mine = snapshot.decorations.filter((d) => d.participantId === meId);
  const selected = mine.find((d) => d.id === selectedId) ?? null;

  const stack = selected ? mine.filter((d) => d.x === selected.x && d.y === selected.y) : [];
  const nextInStack = stack.length > 1 ? stack[(stack.findIndex((d) => d.id === selectedId) + 1) % stack.length] : null;

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    if (open && !panel.open) panel.showModal();
    if (!open && panel.open) panel.close();
  }, [open]);

  // 고른 장식이 다른 브라우저에서 떼어져 목록에서 사라지면 선택을 푼다.
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null);
  }, [selectedId, selected]);

  // 방향키로 옮긴 자리는 멈춘 뒤 저장한다. 그 전에 같은 장식을 다시 옮기거나 떼면(superseding) 그 동작이 대신하고,
  // 창을 닫거나(창이 떼어진다) 다른 장식을 만지면 기다리지 않고 바로 저장한다.
  function endNudge(superseding?: string) {
    const pending = nudge.current;
    if (!pending) return;
    nudge.current = null;
    clearTimeout(pending.timer);
    setDrag((current) => (current?.id === pending.id && current.pointerId === null ? null : current));
    if (pending.id !== superseding) onMove(pending.id, pending.at.x, pending.at.y);
  }
  useEffect(() => () => endNudge(), []);

  function move(id: string, x: number, y: number) {
    endNudge(id);
    onMove(id, x, y);
  }

  function remove(id: string) {
    endNudge(id);
    onRemove(id);
  }

  function toScene(clientX: number, clientY: number) {
    const rect = canvas.current!.getBoundingClientRect();
    return {
      x: Math.floor(CROP.x + ((clientX - rect.left) / rect.width) * CROP.width),
      y: Math.floor(CROP.y + ((clientY - rect.top) / rect.height) * CROP.height),
    };
  }

  function say(text: string | null) {
    onDismissNotice();
    setHint(text);
  }

  // 고른 자리에 장식을 달거나, 고른 내 장식을 그 자리로 옮긴다. 손가락·마우스와 키보드가 같이 쓴다.
  function placeAt(point: { x: number; y: number }) {
    if (!isOnTree(point.x, point.y)) {
      say("초록 트리 위를 눌러 주세요.");
      return;
    }
    if (selected) {
      move(selected.id, point.x, point.y);
      say(`${withObject(KIND_LABELS[selected.kind])} 옮겼어요.`);
      return;
    }
    if (!tool) {
      say("아래에서 장식을 고르거나 내 장식을 눌러 보세요.");
      return;
    }
    setPlacingNext(false);
    say(`${withObject(KIND_LABELS[tool])} 달았어요.`);
    onAdd(tool, point.x, point.y);
  }

  function onCanvasClick(event: MouseEvent<HTMLDivElement>) {
    placeAt(toScene(event.clientX, event.clientY));
  }

  // 키보드: 트리 칸에 초점을 두고 방향키(Shift면 5칸)로 자리를 고른 뒤 Enter·Space로 달거나 옮긴다.
  function onCanvasKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return; // 내 장식 버튼의 키는 그 버튼이 처리한다
    const delta = ARROWS[event.key];
    if (delta) {
      event.preventDefault();
      const step = event.shiftKey ? 5 : 1;
      const next = clampToTree(cursor.x + delta[0] * step, cursor.y + delta[1] * step);
      setCursor(next);
      say(describeSpot(next));
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      placeAt(cursor);
    }
  }

  function select(id: string | null) {
    setPlacingNext(false);
    setSelectedId(id);
    if (id) setTool(null);
    say(id ? "트리를 누르거나 끌어서 옮기고, 떼려면 ‘떼기’를 누르세요." : null);
  }

  function onItemPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const button = nearestOwnButton(event);
    const d = mine.find((item) => item.id === button.dataset.decorationId);
    if (!d) return;
    event.preventDefault();
    button.focus({ preventScroll: true });
    // 방향키로 옮기던 장식을 잡으면 옮긴 자리에서 끌기 시작하고, 저장은 손을 뗄 때 정한다.
    const pending = nudge.current;
    if (pending?.id === d.id) clearTimeout(pending.timer);
    else endNudge();
    const from = pending?.id === d.id ? pending.at : d;
    const press = toScene(event.clientX, event.clientY);
    const offset = { x: from.x - press.x, y: from.y - press.y };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: d.id, ...from, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, offset, moved: false });
  }

  function onItemPointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const moved = drag.moved || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > DRAG_THRESHOLD_PX;
    if (!moved) return;
    const point = toScene(event.clientX, event.clientY);
    setDrag({ ...drag, ...clampToTree(point.x + drag.offset.x, point.y + drag.offset.y), moved });
  }

  function onItemPointerUp(event: PointerEvent<HTMLButtonElement>) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    setDrag(null);
    if (drag.moved) {
      move(drag.id, drag.x, drag.y);
      setSelectedId(drag.id);
      setTool(null);
      say("옮겼어요.");
    } else {
      endNudge();
      select(selectedId === drag.id ? null : drag.id);
    }
  }

  // 키보드: 방향키로 1px씩 옮기고, 멈추면 저장한다. Delete·Backspace는 떼기.
  function onItemKeyDown(event: KeyboardEvent<HTMLButtonElement>, d: Decoration) {
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      remove(d.id);
      select(null);
      return;
    }
    const delta = step[event.key];
    if (!delta) return;
    event.preventDefault();
    const pending = nudge.current;
    if (pending?.id === d.id) clearTimeout(pending.timer);
    else endNudge();
    const from = pending?.id === d.id ? pending.at : d;
    const next = clampToTree(from.x + delta[0], from.y + delta[1]);
    setDrag({ id: d.id, ...next, pointerId: null, startX: 0, startY: 0, offset: { x: 0, y: 0 }, moved: true });
    setSelectedId(d.id);
    setTool(null);
    setPlacingNext(false);
    nudge.current = { id: d.id, at: next, timer: setTimeout(() => endNudge(), NUDGE_SAVE_MS) };
  }

  const message = snapshot.notice ? NOTICE_TEXT[snapshot.notice.kind] : hint;
  const status =
    snapshot.phase === "denied"
      ? "이 방의 참여자로 확인되지 않아 장식을 바꿀 수 없어요. 방에 다시 들어와 주세요."
      : snapshot.phase === "loading"
        ? snapshot.connection === "retrying"
          ? "장식을 불러오지 못했어요. 다시 시도하는 중…"
          : "장식을 불러오는 중…"
        : snapshot.connection === "retrying"
          ? "연결이 불안정해요. 장식을 다시 불러오는 중…"
          : null;
  const disabled = snapshot.phase !== "ready";

  return (
    <dialog
      ref={dialog}
      className="tree-editor"
      aria-labelledby={titleId}
      onClose={() => {
        setPlacingNext(false);
        setDrag(null);
        setSelectedId(null);
        setHint(null);
        onClose();
      }}
    >
      <header className="tree-editor__header">
        <h2 id={titleId}>트리 꾸미기</h2>
        <p>
          내 장식 {mine.length}개 (최대 {DECORATIONS_PER_PARTICIPANT}개) · 모두 {snapshot.decorations.length}개
        </p>
      </header>

      <div
        ref={canvas}
        className="tree-editor__canvas"
        style={{
          backgroundImage: `url(${winterRoom})`,
          backgroundSize: `${(SCENE.width / CROP.width) * 100}% ${(SCENE.height / CROP.height) * 100}%`,
          backgroundPosition: `${(CROP.x / (SCENE.width - CROP.width)) * 100}% ${(CROP.y / (SCENE.height - CROP.height)) * 100}%`,
        }}
        data-mode={selected ? "move" : placingNext ? "place-next" : tool ? "add" : "idle"}
        role="application"
        aria-roledescription="트리"
        aria-label={selected ? `내 ${withObject(KIND_LABELS[selected.kind])} 옮길 자리 고르기` : "장식을 달 자리 고르기"}
        aria-describedby={keyboardHelpId}
        tabIndex={disabled ? -1 : 0}
        onClick={disabled ? undefined : onCanvasClick}
        onKeyDown={disabled ? undefined : onCanvasKeyDown}
      >
        <span className="tree-editor__cursor" style={placeStyle(cursor, CROP)} aria-hidden="true" />
        {snapshot.decorations.map((d) => {
          const own = d.participantId === meId;
          const at = drag?.id === d.id ? drag : d;
          const sprite = <DecorationSprite kind={d.kind} palette={paletteFor(d.participantId, participants)} />;
          if (!own) {
            return (
              <span key={d.id} className="tree-editor__item" style={placeStyle(at, CROP)} data-decoration-id={d.id}>
                {sprite}
              </span>
            );
          }
          return (
            <button
              key={d.id}
              type="button"
              className="tree-editor__item tree-editor__item--own"
              style={placeStyle(at, CROP)}
              data-decoration-id={d.id}
              data-selected={d.id === selectedId}
              data-pending={snapshot.pending.has(d.id)}
              aria-pressed={d.id === selectedId}
              aria-label={`내 ${KIND_LABELS[d.kind]}, ${describeSpot(d)}${snapshot.pending.has(d.id) ? " (저장 중)" : ""}`}
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation();
                // 키보드(Enter·Space)로 누른 경우. 손가락·마우스 선택은 pointerup에서 처리한다.
                if (event.detail === 0) select(selectedId === d.id ? null : d.id);
              }}
              onPointerDown={onItemPointerDown}
              onPointerMove={onItemPointerMove}
              onPointerUp={onItemPointerUp}
              onPointerCancel={() => {
                endNudge();
                setDrag(null);
              }}
              onKeyDown={(event) => onItemKeyDown(event, d)}
            >
              {sprite}
            </button>
          );
        })}
      </div>

      {status && (
        <p className="tree-editor__connection" role="status">
          {status}
        </p>
      )}
      <p className="tree-editor__status" role="status">
        {message ?? (selected ? "트리를 눌러 옮길 자리를 고르세요." : tool ? "트리를 눌러 장식을 다세요." : "")}
      </p>
      <p id={keyboardHelpId} className="tree-editor__keys">
        키보드: 트리에서 방향키(Shift는 5칸)로 자리를 고르고 Enter로 달거나 옮겨요. 내 장식에서 Enter로 고르고 Delete로 떼요.
      </p>

      {selected ? (
        <div className="tree-editor__actions" role="group" aria-label="고른 장식">
          {nextInStack && (
            <button
              type="button"
              onClick={() => {
                setSelectedId(nextInStack.id);
                canvas.current?.querySelector<HTMLButtonElement>(`[data-decoration-id="${nextInStack.id}"]`)?.focus({ preventScroll: true });
                say(`겹친 내 장식 ${stack.indexOf(nextInStack) + 1}/${stack.length} · ${KIND_LABELS[nextInStack.kind]}`);
              }}
            >
              겹친 다음 장식 고르기
            </button>
          )}
          <button
            type="button"
            className="tree-editor__danger"
            disabled={disabled}
            onClick={() => {
              remove(selected.id);
              select(null);
              setHint(`${withObject(KIND_LABELS[selected.kind])} 뗐어요.`);
            }}
          >
            떼기
          </button>
          <button type="button" onClick={() => select(null)}>
            선택 해제
          </button>
        </div>
      ) : (
        <div className="tree-editor__palette" role="group" aria-label="달 장식 고르기">
          {DECORATION_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={tool === kind}
              disabled={disabled}
              onClick={() => {
                const place = !(placingNext && tool === kind);
                setTool(place ? kind : null);
                setPlacingNext(place);
                say(place ? "달 자리를 누르세요. 장식이 있는 자리에도 달 수 있어요." : null);
              }}
            >
              <DecorationSprite kind={kind} palette={myPalette} />
              <span>{KIND_LABELS[kind]}</span>
            </button>
          ))}
        </div>
      )}

      <form method="dialog" className="tree-editor__done">
        <button type="submit">다 꾸몄어요</button>
      </form>
    </dialog>
  );
}

// 받침이 있으면 "을", 없으면 "를".
function withObject(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  const hasFinal = code >= 0 && code <= 11171 && code % 28 !== 0;
  return `${word}${hasFinal ? "을" : "를"}`;
}
