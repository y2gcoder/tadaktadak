import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { GiftsResponse } from "../../../shared/gifts";
import type { HeroColor } from "../../../shared/hero-colors";
import type { Photo } from "../../../shared/photos";
import type { RoomState } from "../../../shared/rooms";
import { api, ApiFailure } from "../../lib/api";
import { matchRoomPath, navigate, roomPath } from "../../lib/router";
import { useOpening } from "../../lib/useOpening";
import { CardComposer } from "../cards/CardComposer";
import { CardInbox } from "../cards/CardInbox";
import { useTreeDecorations } from "../decorations/TreeDecorations";
import { GiftBoxes } from "../gifts/GiftBoxes";
import { GiftComposer } from "../gifts/GiftComposer";
import { GiftShelf } from "../gifts/GiftShelf";
import { useGifts } from "../gifts/useGifts";
import { LivingRoom } from "../living-room/LivingRoom";
import { PhotoFrame } from "../photos/PhotoFrame";
import { consumeFreshEntry, isFreshEntry } from "../reentry/fresh-entry";
import { PersonalCodeCard } from "../reentry/PersonalCodeCard";
import { ReentryForm } from "../reentry/ReentryForm";
import { CopyCodeButton } from "./CopyCodeButton";
import { InviteLinkActions } from "./InviteLinkActions";
import { RoomManagementDialog, type ManagementAction } from "./RoomManagementDialog";
import { leaveRoom, RoomDoorLink, RoomMenu, RoomPanel, type RoomPanelKind } from "./RoomMenu";

type Load = { state: "loading" } | { state: "ready"; room: RoomState } | { state: "denied" } | { state: "error" };
const ROOM_POLL_MS = 3000;
const ROOM_REQUEST_TIMEOUT_MS = 10_000;
// 방금 저장한 색을 덧입히는 끝. 저장한 순번 이상을 다시 읽으면 바로 끝나고, 아니어도(D1을 옛 시점으로 복구해 순번이 내려간 경우,
// 다시 읽기가 계속 실패하는 경우) 성공한 다시 읽기 3번이나 12초가 지나면 끝나 서버 값을 따른다.
const SAVED_COLOR_READS = 3;
const SAVED_COLOR_MS = 12_000;
type SavedColor = { participantId: string; color: HeroColor | null; revision: number; reads: number; until: number };

// 다시 읽은 방 상태로 덧입힌 색의 끝을 정한다.
function settleSavedColor(saved: SavedColor | null, room: RoomState): SavedColor | null {
  if (!saved || saved.participantId !== room.me.id) return saved;
  if (room.me.colorRevision >= saved.revision) return null;
  const reads = saved.reads + 1;
  return reads >= SAVED_COLOR_READS ? null : { ...saved, reads };
}

// 방 화면. 서버가 이 브라우저의 세션이 방 참여자인지 확인한 뒤에만 방 상태(RoomState)를 받는다.
export function RoomScreen({ roomId }: { roomId: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const revision = useRef(0);
  // 방 상태를 지금 한 번 더 읽는다(다시 읽는 중이면 그 뒤에 한 번 더). 이 다시 읽기는 아래 revision 가드를 그대로 거친다.
  const pull = useRef(() => {});
  // 방금 저장한 색. 다시 읽은 방 상태는 언제나 받되(참여자·입장 코드·사진 등), 그 상태의 내 순번이 저장한 순번보다 낮으면
  // 내 색만 이 색으로 덧입힌다. 저장 전에 읽은 다시 읽기가 늦게 와도 옛 색으로 깜빡이지 않게 하는 것이고, 끝이 있다(settleSavedColor).
  const [savedColor, setSavedColor] = useState<SavedColor | null>(null);
  const current = useRef(load);
  current.current = load;
  useEffect(() => {
    if (!savedColor) return;
    const timer = window.setTimeout(() => setSavedColor((now) => now === savedColor ? null : now), savedColor.until - Date.now());
    return () => window.clearTimeout(timer);
  }, [savedColor]);

  useEffect(() => {
    let active = true;
    let inFlight: AbortController | null = null;
    let foregroundPending = false;
    let again = false;

    async function refresh() {
      if (!active || inFlight || document.visibilityState !== "visible") return;
      const foregroundVisit = foregroundPending;
      foregroundPending = false;
      const controller = new AbortController();
      inFlight = controller;
      const startedAt = revision.current;
      const timeout = window.setTimeout(() => controller.abort(), ROOM_REQUEST_TIMEOUT_MS);
      try {
        const room = await api.getRoom(roomId, controller.signal);
        if (!active) return;
        if (startedAt === revision.current) {
          setLoad({ state: "ready", room });
          setSavedColor((saved) => settleSavedColor(saved, room));
        }
        if (foregroundVisit && !foregroundPending && room.winter2026ReturnOpen) recordVisibleRoomVisit(roomId);
      } catch (error) {
        if (!active || startedAt !== revision.current) return;
        if (error instanceof ApiFailure && error.status === 404) setLoad({ state: "denied" });
        else setLoad((previous) => previous.state === "loading" ? { state: "error" } : previous);
      } finally {
        window.clearTimeout(timeout);
        inFlight = null;
        if (foregroundPending || again) {
          again = false;
          void refresh();
        }
      }
    }

    function foreground() {
      foregroundPending = document.visibilityState === "visible";
      if (foregroundPending) void refresh();
    }

    function restore(event: PageTransitionEvent) {
      if (event.persisted) foreground();
    }

    pull.current = () => {
      if (inFlight) again = true;
      else void refresh();
    };
    foreground();
    const timer = window.setInterval(refresh, ROOM_POLL_MS);
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("pageshow", restore);
    return () => {
      active = false;
      pull.current = () => {};
      inFlight?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("pageshow", restore);
    };
  }, [roomId]);

  if (load.state === "loading") {
    return (
      <main className="shell" aria-busy="true">
        <p role="status">방을 여는 중…</p>
      </main>
    );
  }
  if (load.state === "denied") {
    return (
      <main className="shell">
        <h1>들어갈 수 없는 방</h1>
        <p>
          이 브라우저는 아직 이 방의 참여자가 아니에요. 전에 다른 브라우저나 카카오톡에서 들어갔다면 아래에 개인 코드를 넣어 내 양말을
          찾아 주세요. 처음이면 처음 화면에서 받은 입장 코드로 들어와 주세요.
        </p>
        <ReentryForm
          onEntered={({ rejoined: _rejoined, ...room }) => {
            if (room.room.id !== roomId) {
              navigate(roomPath(room.room.id));
              return;
            }
            revision.current += 1;
            setLoad({ state: "ready", room });
            if (room.winter2026ReturnOpen) recordVisibleRoomVisit(roomId);
          }}
        />
        <HomeLink />
      </main>
    );
  }
  if (load.state === "error") {
    return (
      <main className="shell">
        <h1>방을 열지 못했어요</h1>
        <p role="alert">잠시 후 다시 시도해 주세요.</p>
        <HomeLink />
      </main>
    );
  }
  const shown = savedColor && savedColor.participantId === load.room.me.id && load.room.me.colorRevision < savedColor.revision
    ? withColor(load.room, savedColor.participantId, savedColor.color)
    : load.room;
  return (
    <RoomView
      key={load.room.me.id}
      state={shown}
      onRoomChange={(room) => {
        revision.current += 1;
        setLoad({ state: "ready", room });
      }}
      onColorSaved={(participantId, color, colorRevision) => {
        // 저장 응답은 색과 순번뿐이다. 방 상태는 곧바로 다시 읽어 맞춘다. 이미 그 순번 이상의 방 상태를 보고 있으면
        // (다른 기기가 그 뒤에 저장한 것을 읽은 뒤 늦게 온 응답) 덧입히지 않는다.
        const now = current.current;
        const seen = now.state === "ready" && now.room.me.id === participantId ? now.room.me.colorRevision : -1;
        if (colorRevision > seen) {
          setSavedColor({ participantId, color, revision: colorRevision, reads: 0, until: Date.now() + SAVED_COLOR_MS });
        }
        pull.current();
      }}
      onPhotosChange={(photos) => {
        revision.current += 1;
        setLoad((current) => current.state === "ready" ? { state: "ready", room: { ...current.room, photos } } : current);
      }}
    />
  );
}

function withColor(room: RoomState, participantId: string, color: HeroColor | null): RoomState {
  return {
    ...room,
    me: { ...room.me, color },
    participants: room.participants.map((participant) => participant.id === participantId ? { ...participant, color } : participant),
  };
}

function recordVisibleRoomVisit(roomId: string) {
  if (document.visibilityState !== "visible" || matchRoomPath(window.location.pathname) !== roomId) return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), ROOM_REQUEST_TIMEOUT_MS);
  void api.recordWinter2026Return(roomId, controller.signal)
    .catch(() => {})
    .finally(() => window.clearTimeout(timeout));
}

function RoomView({ state, onRoomChange, onColorSaved, onPhotosChange }: {
  state: RoomState;
  onRoomChange: (room: RoomState) => void;
  onColorSaved: (participantId: string, color: HeroColor | null, colorRevision: number) => void;
  onPhotosChange: (photos: Photo[]) => void;
}) {
  const { room, me, participants } = state;
  const [action, setAction] = useState<ManagementAction | null>(null);
  const [codeNotice, setCodeNotice] = useState("");
  const [participantNotice, setParticipantNotice] = useState("");
  const participantsTitle = useRef<HTMLHeadingElement>(null);
  // A가 여는 화면은 열 때마다 새로 그린다(useOpening). 카드 쓰기 창은 쓰던 글이 다른 받는 사람에게 넘어가지도 않는다.
  const composer = useOpening<string>();
  const inbox = useOpening();
  const recipient = participants.find(({ id }) => id === composer.opened?.value);
  const tree = useTreeDecorations({ roomId: room.id, meId: me.id, participants });
  const gifts = useGifts(room.id);
  const giftView = useOpening<"compose" | "shelf">();
  const photo = useOpening();
  const [panel, setPanel] = useState<RoomPanelKind | null>(null);
  // 첫 렌더부터 환영창 여부를 알아야 거실 조작 안내가 환영창보다 먼저 뜨지 않는다.
  const [welcome, setWelcome] = useState<"open" | "dismissed" | null>(() => (isFreshEntry(room.id, me.id) ? "open" : null));
  const welcomeDescription = useId();
  const roomTitle = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (consumeFreshEntry(room.id, me.id)) setWelcome("open");
  }, [room.id, me.id]);
  // 대화창을 연 버튼. 닫을 때 이 버튼으로 초점을 돌려준다. 터치로 누르면 버튼에 초점이 가지 않는 브라우저(WebKit)에서는
  // 브라우저가 돌려줄 곳이 문서나 바깥 대화창이 되기 때문이다.
  const panelTrigger = useRef<HTMLElement | null>(null);
  const actionTrigger = useRef<HTMLElement | null>(null);

  function openPanel(next: RoomPanelKind, trigger: HTMLElement) {
    panelTrigger.current = trigger;
    setPanel(next);
  }

  function closePanel() {
    setPanel(null);
    panelTrigger.current?.focus();
  }

  function startAction(next: ManagementAction, trigger: HTMLElement) {
    actionTrigger.current = trigger;
    setAction(next);
  }

  // 확인 창을 취소(취소·Esc)하면 그 창을 연 코드 바꾸기·내보내기 버튼으로 돌아간다.
  function cancelAction() {
    setAction(null);
    actionTrigger.current?.focus();
  }

  function managementComplete(next: RoomState) {
    if (action?.type === "rotate") {
      setCodeNotice("입장 코드를 바꿨어요.");
      actionTrigger.current?.focus();
    }
    if (action?.type === "remove") {
      // 누른 내보내기 버튼은 목록에서 사라지므로 참여자 대화창 제목(새 인원수)으로 초점을 옮긴다.
      setParticipantNotice(`${action.participant.name} 님을 내보냈어요.`);
      participantsTitle.current?.focus();
    }
    setAction(null);
    onRoomChange(next);
  }

  return (
    <main data-room-id={room.id}>
      <LivingRoom
        name="겨울 거실"
        titleRef={roomTitle}
        titleAside={<RoomDoorLink />}
        onLeave={leaveRoom}
        guideOnHold={welcome === "open"}
        menu={<RoomMenu participantCount={participants.length} onOpen={openPanel} />}
        hint={welcome === "dismissed" ? "트리 앞에 서서 A를 눌러 장식을 달아보세요." : undefined}
        participants={participants}
        currentParticipantId={me.id}
        photoFrame={
          <PhotoFrame
            roomId={room.id}
            photos={state.photos ?? []}
            me={me}
            participants={participants}
            opening={photo.opened?.key ?? null}
            onChange={onPhotosChange}
            onClose={photo.close}
          />
        }
        onOpenPhoto={() => photo.open(true)}
        onWriteCard={composer.open}
        onSaveColor={async (color) => {
          // 다른 쓰기와 같이 10초 안에 답이 없으면 그만두고 실패로 알린다. 옷장 창은 닫기·Esc로 다시 나갈 수 있다.
          const controller = new AbortController();
          const timeout = window.setTimeout(() => controller.abort(), ROOM_REQUEST_TIMEOUT_MS);
          try {
            const saved = await api.saveColor(room.id, { color }, controller.signal);
            onColorSaved(me.id, saved.color, saved.colorRevision);
          } finally {
            window.clearTimeout(timeout);
          }
        }}
        treeDecorations={tree.layer}
        onDecorateTree={tree.open}
        onReadCards={() => inbox.open(true)}
        giftBoxes={<GiftBoxes ids={gifts.gifts?.gifts.map(({ id }) => id) ?? null} />}
        gifts={giftObject(gifts.gifts, {
          leave: () => giftView.open("compose"),
          open: () => giftView.open("shelf"),
        })}
      />
      {giftView.opened?.value === "compose" && (
        <GiftComposer
          key={giftView.opened.key}
          roomId={room.id}
          opened={gifts.gifts?.open ?? false}
          onSent={(gift) => gifts.addLocal({ ...gift, from: { id: me.id, name: me.name } })}
          onClose={giftView.close}
        />
      )}
      {giftView.opened?.value === "shelf" && (
        <GiftShelf
          key={giftView.opened.key}
          gifts={gifts.gifts}
          participants={participants}
          onRefresh={gifts.refresh}
          onClose={giftView.close}
        />
      )}
      {recipient && <CardComposer key={composer.opened?.key} roomId={room.id} recipient={recipient} onClose={composer.close} />}
      {tree.editor}
      {inbox.opened && <CardInbox key={inbox.opened.key} roomId={room.id} participants={participants} onClose={inbox.close} />}

      {welcome === "open" && (
        <RoomPanel
          kind="welcome"
          title="겨울 거실에 온 걸 환영해요"
          descriptionId={welcomeDescription}
          onClose={() => {
            setWelcome("dismissed");
            roomTitle.current?.focus();
          }}
        >
          <PersonalCodeCard roomId={room.id} welcomeDescriptionId={welcomeDescription} />
        </RoomPanel>
      )}
      {panel === "invite" && (
        <RoomPanel kind="invite" title="초대하기" onClose={closePanel}>
          <p className="hint">함께할 사람에게 초대 링크나 방 입장 코드를 보내 주세요.</p>
          <p className="room-panel__label">방 입장 코드</p>
          <div className="code-row">
            <p className="room-code">{formatCode(room.code)}</p>
            <CopyCodeButton key={room.code} code={room.code} />
            {me.role === "owner" && (
              <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={(event) => {
                setCodeNotice("");
                startAction({ type: "rotate", code: room.code }, event.currentTarget);
              }}>코드 바꾸기</button>
            )}
          </div>
          <InviteLinkActions key={room.code} code={room.code} />
          {me.role === "owner"
            ? <p className="hint">코드를 바꾸면 이전 코드로는 새로 들어올 수 없고 이전 초대 링크도 막혀요. 이미 들어온 사람은 그대로예요.</p>
            : <p className="hint">입장 코드는 방장만 바꿀 수 있어요.</p>}
          <p className="hint management-status" role="status">{codeNotice}</p>
        </RoomPanel>
      )}
      {panel === "personal" && (
        <RoomPanel kind="personal" title="내 개인 코드" onClose={closePanel}>
          <PersonalCodeCard roomId={room.id} />
        </RoomPanel>
      )}
      {panel === "people" && (
        <RoomPanel kind="people" title={`함께 있는 사람 ${participants.length}명`} titleRef={participantsTitle} onClose={closePanel}>
          <p className="hint">
            <strong>{me.name}</strong> 이름으로 들어왔어요.{me.role === "owner" ? " 방장은 다른 참여자를 내보낼 수 있어요." : ""}
          </p>
          <ul className="participants">
            {participants.map((p) => (
              <li key={p.id}>
                {p.name}
                {p.role === "owner" ? <span className="badge">방장</span> : null}
                {p.id === me.id ? <span className="badge">나</span> : null}
                {me.role === "owner" && p.role === "member" && p.id !== me.id && (
                  <button
                    type="button"
                    className="secondary-button participant-remove"
                    aria-label={`${p.name} 님 내보내기`}
                    aria-haspopup="dialog"
                    onClick={(event) => {
                      setParticipantNotice("");
                      startAction({ type: "remove", participant: p }, event.currentTarget);
                    }}
                  >
                    내보내기
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="hint management-status" role="status">{participantNotice}</p>
        </RoomPanel>
      )}
      {/* 확인 창은 방 메뉴 대화창 위에 열린다. */}
      {me.role === "owner" && action && (
        <RoomManagementDialog state={state} action={action} onClose={cancelAction} onComplete={managementComplete} />
      )}
    </main>
  );
}

// 거실의 선물 이름표와 대화창. 공개 전에는 상자 수만 알리고, 공개 뒤에는 열어 보기를 먼저 둔다.
function giftObject(gifts: GiftsResponse | null, run: { leave: () => void; open: () => void }) {
  const leave = { label: "선물 남기기", onSelect: run.leave };
  const count = gifts?.gifts.length ?? 0;
  if (!gifts?.open && count === 0) {
    return {
      label: "선물",
      description: "트리 아래 선물 자리가 아직 비어 있다. 짧은 글을 담아 선물을 남기면 12월 25일 0시(한국 시간)에 방의 모두가 함께 연다.",
      actions: [leave],
    };
  }
  if (!gifts?.open) {
    return {
      label: `선물 ${count}개`,
      description: `트리 아래에 모두가 남긴 선물 상자가 ${count}개 놓여 있다. 누가 무엇을 담았는지는 12월 25일 0시(한국 시간)에 함께 열어 볼 수 있다.`,
      actions: [leave, { label: "선물함 보기", onSelect: run.open }],
    };
  }
  return {
    label: count ? `선물 ${count}개` : "선물",
    description: count
      ? `트리 아래에 모두가 남긴 선물 상자가 ${count}개 놓여 있다. 이제 하나씩 열어 볼 수 있다.`
      : "아직 트리 아래에 남긴 선물이 없다. 짧은 글을 담아 방의 모두에게 선물을 남길 수 있다.",
    actions: [{ label: "선물 열어 보기", onSelect: run.open }, leave],
  };
}

function HomeLink() {
  return (
    <a
      className="home-link"
      href="/"
      onClick={(event) => {
        event.preventDefault();
        navigate("/");
      }}
    >
      처음 화면으로
    </a>
  );
}

// 읽기 쉽게 4자리씩 띄운다. 복사하는 값은 숫자 8자리 그대로다.
function formatCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}
