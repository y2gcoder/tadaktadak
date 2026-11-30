import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { NAME_MAX_LENGTH, normalizeRoomCode, type MyRoomsResponse } from "../../../shared/rooms";
import { Field } from "../../components/Field";
import { api } from "../../lib/api";
import { describeFailure, type FailureMessage } from "../../lib/messages";
import { navigate, roomPath } from "../../lib/router";
import { FRESH_ENTRY } from "../reentry/fresh-entry";
import { ReentryForm } from "../reentry/ReentryForm";

// 입장 화면: 이 브라우저가 이미 참여한 방으로 이어 들어가기, 입장 코드로 새로 들어가기, 다른 브라우저에서 개인 코드로 다시 들어가기, 새 방 만들기.
export function EntryScreen() {
  return (
    <main className="shell entry">
      <header className="entry-title">
        <h1>타닥타닥</h1>
        <p>{christmasCountdown()}</p>
      </header>
      <MyRooms />
      <JoinForm />
      <ReentryForm />
      <CreateForm />
    </main>
  );
}

function MyRooms() {
  const [rooms, setRooms] = useState<MyRoomsResponse["rooms"]>([]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .myRooms(controller.signal)
      .then((res) => setRooms(res.rooms))
      .catch(() => {
        // 목록을 못 읽어도 코드로 들어갈 수 있으므로 화면을 막지 않는다.
      });
    return () => controller.abort();
  }, []);

  if (rooms.length === 0) return null;
  return (
    <section className="card" aria-labelledby="my-rooms-title">
      <h2 id="my-rooms-title">이어서 들어가기</h2>
      <ul className="room-links">
        {rooms.map((room) => (
          <li key={room.id}>
            <a
              href={roomPath(room.id)}
              onClick={(event) => {
                event.preventDefault();
                navigate(roomPath(room.id));
              }}
            >
              {room.me.name} 이름으로 들어간 방{room.me.role === "owner" ? " · 방장" : ""}
              <small>{formatJoinedAt(room.joinedAt)}</small>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

function JoinForm() {
  const id = useId();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<FailureMessage | null>(null);
  const [pending, setPending] = useState(false);
  const [codeHint, setCodeHint] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFailure(null);
    try {
      const res = await api.joinRoom(code, name);
      navigate(roomPath(res.room.id), res.rejoined ? null : FRESH_ENTRY);
    } catch (error) {
      const message = describeFailure(error);
      setFailure(message);
      setPending(false);
      // 오류가 붙은 입력란으로 초점을 옮겨 화면 낭독기가 오류를 읽게 한다.
      (message.field === "name" ? nameRef : codeRef).current?.focus();
    }
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>입장 코드로 들어가기</h2>
      <p className="hint">처음 들어가는 방이면 받은 입장 코드와 이름을 넣어 주세요.</p>
      <form onSubmit={submit}>
        <Field
          id={`${id}-code`}
          label="방 입장 코드 (숫자 8자리)"
          error={failure?.field === "code" ? failure.text : codeHint}
          ref={codeRef}
          className="code-input"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{8}"
          required
          value={code}
          onChange={(event) => {
            // 영문이 섞였으면 개인 코드를 잘못 넣은 것이다. 숫자만 남겨 엉뚱한 방 코드를 만들지 않고 알맞은 칸을 알려 준다.
            if (/[A-Za-z]/.test(event.target.value)) {
              setCode("");
              setCodeHint("영문이 섞인 코드는 개인 코드예요. 아래 \"개인 코드로 다시 들어가기\"에 넣어 주세요.");
              return;
            }
            setCodeHint(null);
            setCode(normalizeRoomCode(event.target.value));
          }}
          placeholder="12345678"
        />
        <Field
          id={`${id}-name`}
          label="방에서 쓸 이름"
          error={failure?.field === "name" ? failure.text : null}
          ref={nameRef}
          autoComplete="nickname"
          required
          maxLength={NAME_MAX_LENGTH * 2}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {failure?.field === "form" ? (
          <p className="form-error" role="alert">
            {failure.text}
          </p>
        ) : null}
        <button type="submit" disabled={pending}>
          {pending ? "들어가는 중…" : "들어가기"}
        </button>
      </form>
    </section>
  );
}

function CreateForm() {
  const id = useId();
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<FailureMessage | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFailure(null);
    try {
      const res = await api.createRoom(name);
      navigate(roomPath(res.room.id), FRESH_ENTRY);
    } catch (error) {
      const message = describeFailure(error);
      setFailure(message);
      setPending(false);
      if (message.field === "name") nameRef.current?.focus();
    }
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>새 방 만들기</h2>
      <p className="hint">방을 만들면 숫자 8자리 입장 코드가 나와요. 함께할 사람에게 보내 주세요.</p>
      <form onSubmit={submit}>
        <Field
          id={`${id}-name`}
          label="방에서 쓸 이름"
          error={failure?.field === "name" ? failure.text : null}
          ref={nameRef}
          autoComplete="nickname"
          required
          maxLength={NAME_MAX_LENGTH * 2}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {failure && failure.field !== "name" ? (
          <p className="form-error" role="alert">
            {failure.text}
          </p>
        ) : null}
        <button type="submit" disabled={pending}>
          {pending ? "만드는 중…" : "방 만들기"}
        </button>
      </form>
    </section>
  );
}

function christmasCountdown(now = Date.now()): string {
  const kst = new Date(now + 9 * 60 * 60 * 1000);
  const today = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
  const days = Math.round((Date.UTC(2026, 11, 25) - today) / (24 * 60 * 60 * 1000));
  if (days > 0) return `크리스마스까지 ${days}일`;
  if (days === 0) return "메리 크리스마스";
  return "겨울 거실";
}

function formatJoinedAt(iso: string): string {
  return new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" }).format(new Date(iso)) + " 입장";
}
