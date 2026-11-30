import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { NAME_MAX_LENGTH, normalizeRoomCode, type MyRoomsResponse } from "../../../shared/rooms";
import { Field } from "../../components/Field";
import { api } from "../../lib/api";
import { describeFailure, type FailureMessage } from "../../lib/messages";
import { navigate, roomPath } from "../../lib/router";
import { FRESH_ENTRY } from "../reentry/fresh-entry";
import { ReentryForm } from "../reentry/ReentryForm";
import "./entry.css";
import { christmasCountdown, TitleScene } from "./TitleScene";

// 입장 화면: 이 브라우저가 이미 참여한 방으로 이어 들어가기, 입장 코드로 새로 들어가기, 다른 브라우저에서 개인 코드로 다시 들어가기, 새 방 만들기.
export function EntryScreen() {
  const rooms = useMyRooms();
  // 방 화면에서 "처음 화면으로"로 돌아오면 이전 스크롤 위치가 남아 제목 장면과 '이어서 들어가기'가 화면 밖에 있다.
  // 중괄호로 감싸 scrollTo의 반환값(최신 브라우저는 Promise)이 정리 함수로 오해되지 않게 한다.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <main className="shell entry">
      <TitleScene countdown={christmasCountdown()} />
      <nav aria-label="입장 방법 바로가기">
        <ul className="entry-jumps" data-count={rooms.length > 0 ? 4 : 3}>
          {rooms.length > 0 ? (
            <li>
              <JumpLink target="entry-my-rooms">이어서 들어가기</JumpLink>
            </li>
          ) : null}
          <li>
            <JumpLink target="entry-join">받은 코드로</JumpLink>
          </li>
          <li>
            <JumpLink target="entry-reenter">개인 코드로</JumpLink>
          </li>
          <li>
            <JumpLink target="entry-create">방 만들기</JumpLink>
          </li>
        </ul>
      </nav>
      <MyRooms rooms={rooms} />
      <JoinForm />
      <ReentryForm />
      <CreateForm />
    </main>
  );
}

// 같은 브라우저의 세션으로 이미 참여한 방 목록. 못 읽어도 코드로 들어갈 수 있으므로 화면을 막지 않는다.
function useMyRooms() {
  const [rooms, setRooms] = useState<MyRoomsResponse["rooms"]>([]);
  useEffect(() => {
    const controller = new AbortController();
    api
      .myRooms(controller.signal)
      .then((res) => setRooms(res.rooms))
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return rooms;
}

// 같은 화면 안의 구역으로 옮긴다. 주소를 바꾸지 않고, 낭독기와 키보드 초점이 구역 제목으로 따라가게 한다.
function JumpLink({ target, children }: { target: string; children: string }) {
  return (
    <a
      href={`#${target}`}
      onClick={(event) => {
        event.preventDefault();
        const section = document.getElementById(target);
        const heading = section?.querySelector("h2");
        if (!section || !(heading instanceof HTMLElement)) return;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        section.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }}
    >
      {children}
    </a>
  );
}

function MyRooms({ rooms }: { rooms: MyRoomsResponse["rooms"] }) {
  if (rooms.length === 0) return null;
  return (
    <section id="entry-my-rooms" className="card" aria-labelledby="my-rooms-title">
      <h2 id="my-rooms-title">이어서 들어가기</h2>
      <p className="hint">이 브라우저에서 전에 들어간 방이에요. 코드를 다시 넣지 않고 눌러서 바로 열 수 있어요.</p>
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
      <div className="entry-note">
        <p className="hint">다른 휴대폰이나 브라우저에서는 이 목록이 보이지 않아요. 그때는 개인 코드가 필요해요.</p>
        <JumpLink target="entry-reenter">개인 코드로 다시 들어가기</JumpLink>
      </div>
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
    <section id="entry-join" className="card" aria-labelledby={`${id}-title`}>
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
    <section id="entry-create" className="card" aria-labelledby={`${id}-title`}>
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

function formatJoinedAt(iso: string): string {
  return new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" }).format(new Date(iso)) + " 입장";
}
