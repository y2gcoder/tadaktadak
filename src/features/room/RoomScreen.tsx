import { useEffect, useState } from "react";
import type { RoomState } from "../../../shared/rooms";
import { api, ApiFailure } from "../../lib/api";
import { navigate } from "../../lib/router";
import { CardComposer } from "../cards/CardComposer";
import { useTreeDecorations } from "../decorations/TreeDecorations";
import { CardInbox } from "../cards/CardInbox";
import { LivingRoom } from "../living-room/LivingRoom";
import { PersonalCodeCard } from "../reentry/PersonalCodeCard";
import { CopyCodeButton } from "./CopyCodeButton";

type Load = { state: "loading" } | { state: "ready"; room: RoomState } | { state: "denied" } | { state: "error" };

// 방 화면. 서버가 이 브라우저의 세션이 방 참여자인지 확인한 뒤에만 방 상태(RoomState)를 받는다.
export function RoomScreen({ roomId }: { roomId: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    api
      .getRoom(roomId, controller.signal)
      .then((room) => setLoad({ state: "ready", room }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoad(error instanceof ApiFailure && error.status === 404 ? { state: "denied" } : { state: "error" });
      });
    return () => controller.abort();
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
          이 브라우저는 아직 이 방의 참여자가 아니에요. 처음이면 받은 입장 코드로, 전에 들어갔던 방이면 처음 화면에서 개인 코드로 다시
          들어와 주세요.
        </p>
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
  return <RoomView state={load.room} />;
}

function RoomView({ state }: { state: RoomState }) {
  const { room, me, participants } = state;
  const [recipientId, setRecipientId] = useState<string | null>(null);
  const [readingCards, setReadingCards] = useState(false);
  const recipient = participants.find(({ id }) => id === recipientId);
  const tree = useTreeDecorations({ roomId: room.id, meId: me.id, participants });
  return (
    <main data-room-id={room.id}>
      <LivingRoom
        name="겨울 거실"
        participants={participants}
        currentParticipantId={me.id}
        onWriteCard={setRecipientId}
        treeDecorations={tree.layer}
        onDecorateTree={tree.open}
        onReadCards={() => setReadingCards(true)}
      />
      {recipient && <CardComposer roomId={room.id} recipient={recipient} onClose={() => setRecipientId(null)} />}
      {tree.editor}
      {readingCards && <CardInbox roomId={room.id} onClose={() => setReadingCards(false)} />}

      <div className="shell">
        <header className="room-header">
          <p>
            <strong>{me.name}</strong> 이름으로 들어왔어요.
          </p>
        </header>

        <section className="card" aria-labelledby="room-code-title">
          <h2 id="room-code-title">방 입장 코드</h2>
          <p className="hint">함께할 사람에게 보내는 숫자 8자리 코드예요. 이 코드를 아는 사람만 새로 들어올 수 있어요.</p>
          <div className="code-row">
            <p className="room-code">{formatCode(room.code)}</p>
            <CopyCodeButton code={room.code} />
          </div>
        </section>

        <PersonalCodeCard roomId={room.id} />

        <section className="card" aria-labelledby="participants-title">
          <h2 id="participants-title">함께 있는 사람 {participants.length}명</h2>
          <ul className="participants">
            {participants.map((p) => (
              <li key={p.id}>
                {p.name}
                {p.role === "owner" ? <span className="badge">방장</span> : null}
                {p.id === me.id ? <span className="badge">나</span> : null}
              </li>
            ))}
          </ul>
        </section>

        <HomeLink />
      </div>
    </main>
  );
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
