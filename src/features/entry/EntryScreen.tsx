import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { NAME_MAX_LENGTH, normalizeRoomCode, type MyRoomsResponse } from "../../../shared/rooms";
import { Field } from "../../components/Field";
import { PixelMenuIcon, type PixelMenuIconKind } from "../../components/PixelMenuIcon";
import { api } from "../../lib/api";
import { kakaoInApp } from "../../lib/in-app-browser";
import { consumeInviteCode } from "../../lib/invite-link";
import { describeFailure, type FailureMessage } from "../../lib/messages";
import { navigate, roomPath } from "../../lib/router";
import { enterFreshRoom } from "../reentry/fresh-entry";
import { ReentryForm } from "../reentry/ReentryForm";
import "./entry.css";
import { KakaoNotice } from "./KakaoNotice";
import { christmasCountdown, TitleScene } from "./TitleScene";

// 입장 화면: 이 브라우저가 이미 참여한 방으로 이어 들어가기, 입장 코드로 새로 들어가기, 다른 브라우저에서 개인 코드로 다시 들어가기, 새 방 만들기.
export function EntryScreen() {
  const { rooms, settled } = useMyRooms();
  useHashSection(settled);
  return (
    <main className="shell entry">
      <TitleScene countdown={christmasCountdown()} />
      <nav aria-label="입장 방법 바로가기">
        <ul className="entry-jumps" data-count={rooms.length > 0 ? 4 : 3}>
          {rooms.length > 0 ? (
            <li>
              <JumpLink target="entry-my-rooms" icon="door">이어서 들어가기</JumpLink>
            </li>
          ) : null}
          <li>
            <JumpLink target="entry-join" icon="invite">받은 코드로</JumpLink>
          </li>
          <li>
            <JumpLink target="entry-reenter" icon="personal">개인 코드로</JumpLink>
          </li>
          <li>
            <JumpLink target="entry-create" icon="house">방 만들기</JumpLink>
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
// settled는 읽기가 끝났다(성공이든 실패든)는 표시다. 목록이 생기면 아래 구역이 밀리므로 위치를 다시 맞출 때 쓴다.
function useMyRooms() {
  const [rooms, setRooms] = useState<MyRoomsResponse["rooms"]>([]);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api
      .myRooms(controller.signal)
      .then((res) => setRooms(res.rooms))
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setSettled(true);
      });
    return () => controller.abort();
  }, []);
  return { rooms, settled };
}

// 바로가기 링크가 가리키는 구역(입장 화면의 id). 주소의 해시는 이 목록에 있을 때만 따른다.
const SECTION_IDS = ["entry-my-rooms", "entry-join", "entry-reenter", "entry-create"];

// 구역 제목으로 옮긴다. 낭독기와 키보드 초점도 제목으로 따라가게 한다. 구역이 없으면(예: 참여한 방이 없을 때의 이어서 들어가기) false.
function goToSection(id: string, smooth: boolean): boolean {
  const section = document.getElementById(id);
  const heading = section?.querySelector("h2");
  if (!section || !(heading instanceof HTMLElement)) return false;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  section.scrollIntoView({ behavior: smooth && !reduced ? "smooth" : "auto", block: "start" });
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  return true;
}

function hashSection(): string | null {
  let id: string;
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    return null;
  }
  return SECTION_IDS.includes(id) ? id : null;
}

// 사용자가 마지막으로 직접 만진 구역을 이 history entry의 state에 적어 둔다. 방으로 들어갔다가 일반 뒤로 가기로 돌아올 때
// 방 목록이 위에 끼어들어 그 구역이 화면 밖으로 밀리는 것을 바로잡는 데만 쓴다(해시 딥링크나 새 이동에는 쓰지 않는다).
const REMEMBER_KEY = "entrySection";

function rememberedSection(): string | null {
  const state: unknown = history.state;
  const id = typeof state === "object" && state !== null ? (state as Record<string, unknown>)[REMEMBER_KEY] : null;
  return typeof id === "string" && SECTION_IDS.includes(id) ? id : null;
}

function remember(id: string | null) {
  if (id === null || id === rememberedSection()) return;
  try {
    const state: unknown = history.state;
    history.replaceState({ ...(typeof state === "object" && state !== null ? state : {}), [REMEMBER_KEY]: id }, "");
  } catch {
    // replaceState가 막히면(호출 제한 등) 기억만 건너뛴다.
  }
}

// 구역 제목이 화면 안에 다 보이지 않으면 구역 맨 위로 한 번 옮긴다(초점은 건드리지 않는다).
function revealSection(id: string) {
  const section = document.getElementById(id);
  const heading = section?.querySelector("h2");
  if (!section || !heading) return;
  const rect = heading.getBoundingClientRect();
  if (rect.top >= 0 && rect.bottom <= innerHeight) return;
  section.scrollIntoView({ behavior: "auto", block: "start" });
}

// 입장 화면을 열 때의 위치. 방 화면에서 처음 화면으로 오면 이전 스크롤이 남으므로 맨 위로 되돌리되,
// - 주소에 /#entry-create 같은 바로가기 해시가 있으면(복사한 링크, 새 탭, 뒤로 가기) 렌더가 끝난 뒤 그 구역으로 간다.
//   조건부 구역(참여한 방이 없을 때의 entry-my-rooms)이나 모르는 해시는 맨 위에 둔다.
// - 해시가 없는 일반 뒤로 가기는 브라우저가 스크롤을 복원한다. 방 목록이 늦게 도착해 그 구역이 화면 밖으로 밀리면,
//   사용자가 스크롤·터치하기 전에 한 번만 그 구역을 화면 안으로 되돌린다.
// 방 목록이 늦게 도착해 해시 구역이 밀리면 사용자가 아직 스크롤하지 않았을 때만 한 번 더 맞춘다.
function useHashSection(settled: boolean) {
  const touched = useRef(false);
  const placed = useRef(false);
  const comeBackTo = useRef<string | null>(null);
  const restoring = useRef(true); // 돌아온 직후의 짧은 구간(목록 도착 뒤 600ms까지)
  // 마운트 때의 history entry에서만 읽는다. 해시 딥링크가 있으면 해시가 우선이므로 쓰지 않는다.
  if (!placed.current) comeBackTo.current = hashSection() ? null : rememberedSection();
  useEffect(() => {
    const mark = () => {
      touched.current = true;
    };
    const events = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const name of events) addEventListener(name, mark, { passive: true, once: true });
    const onHashChange = () => {
      const id = hashSection();
      if (id) goToSection(id, true);
    };
    addEventListener("hashchange", onHashChange);
    // 사용자가 직접 만진(입력란 초점, 버튼·링크 누르기) 구역만 기억한다. 스크롤 복원·초점 이동 같은 자동 이동은
    // 기억을 바꾸지 않는다(사용자 입력이 한 번도 없었으면 건너뛴다).
    const rememberTouched = (event: Event) => {
      if (!touched.current) return;
      const section = event.target instanceof Element ? event.target.closest("main section") : null;
      remember(section && SECTION_IDS.includes(section.id) ? section.id : null);
    };
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // 일반 뒤로 가기로 돌아온 직후에는 브라우저가 스크롤을 복원하는데, 방 목록이 그보다 먼저 들어와 있으면
        // 복원된 위치에서는 돌아온 구역이 화면 밖일 수 있다. 사용자가 만지기 전까지 그 구역을 화면 안으로 되돌린다.
        const target = comeBackTo.current;
        if (target && restoring.current && !touched.current) revealSection(target);
      });
    };
    addEventListener("focusin", rememberTouched);
    addEventListener("click", rememberTouched);
    addEventListener("scroll", onScroll, { passive: true });
    return () => {
      for (const name of events) removeEventListener(name, mark);
      removeEventListener("hashchange", onHashChange);
      removeEventListener("focusin", rememberTouched);
      removeEventListener("click", rememberTouched);
      removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);
  useEffect(() => {
    // 처음 한 번: 유효한 해시의 구역으로, 없으면 맨 위로(일반 뒤로 가기로 돌아온 경우는 브라우저 복원에 맡긴다).
    // 읽기가 끝난 뒤(settled)에는 해시 구역 또는 돌아온 구역만 다시 맞춘다.
    const first = !placed.current;
    if (!first && (!settled || touched.current)) return;
    placed.current = true;
    const id = hashSection();
    // 본문을 중괄호로 감싼 이유: scrollTo의 반환값(최신 브라우저는 Promise)이 정리 함수로 오해되면 언마운트 때 TypeError가 난다.
    if (id && goToSection(id, false)) return;
    if (id === null && comeBackTo.current) {
      if (!first) {
        revealSection(comeBackTo.current);
        setTimeout(() => {
          restoring.current = false;
        }, 600);
      }
      return;
    }
    restoring.current = false;
    if (first) window.scrollTo(0, 0);
  }, [settled]);
}

// 같은 화면 안의 구역으로 옮긴다. href는 복사하거나 새 탭으로 열 수 있는 /#구역 주소이고, 누르면 주소를 바꾸지 않고 옮긴다.
function JumpLink({ target, icon, children }: { target: string; icon?: PixelMenuIconKind; children: string }) {
  return (
    <a
      className={icon ? "entry-jump" : undefined}
      href={`/#${target}`}
      onClick={(event) => {
        // 새 탭·새 창으로 열기(Ctrl·Cmd·Shift·Alt 클릭, 가운데 버튼)는 브라우저에 맡긴다.
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        goToSection(target, true);
      }}
    >
      {icon && <PixelMenuIcon kind={icon} />}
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
        {kakaoInApp() ? (
          <p className="hint">
            Safari나 Chrome에서 이어 쓰려면 지금 방에 들어가 방 메뉴의 ‘내 개인 코드’를 복사해 두세요.
          </p>
        ) : null}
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
  const [inApp] = useState(kakaoInApp);

  useLayoutEffect(() => {
    // 부모의 해시 구역 이동보다 먼저 주소를 정리한다. 같은 문서에서 새 초대 링크를 열 때도 적용한다.
    const fillFromInvite = () => {
      const inviteCode = consumeInviteCode();
      if (inviteCode === null) return;
      setCode(inviteCode);
      setName("");
      setFailure(null);
      setCodeHint(inviteCode ? null : "초대 링크의 코드가 올바르지 않아요. 입장 코드를 직접 입력해 주세요.");
    };
    fillFromInvite();
    addEventListener("hashchange", fillFromInvite);
    return () => removeEventListener("hashchange", fillFromInvite);
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFailure(null);
    try {
      const res = await api.joinRoom(code, name);
      if (!nameRef.current || location.pathname !== "/") return;
      if (res.rejoined) navigate(roomPath(res.room.id));
      else enterFreshRoom(res.room.id, res.me.id);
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
      {inApp ? <KakaoNotice inApp={inApp} code={code} /> : null}
      <form aria-labelledby={`${id}-title`} method="post" onSubmit={submit}>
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
      if (nameRef.current) enterFreshRoom(res.room.id, res.me.id);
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
