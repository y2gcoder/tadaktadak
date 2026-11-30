#!/usr/bin/env node
// 방 만들기·입장 API 여정과 권한 경계 점검: node scripts/room-flow.mjs <base-url> <persist-dir>
// smoke.sh가 임시 D1(persist-dir)에 서버를 띄운 뒤 실행한다. 세션 만료는 그 임시 D1에 만든 시각이 오래된 세션을 직접 넣어 확인한다. 브라우저마다 쿠키 저장소를 따로 두고, 클라이언트 IP는 CF-Connecting-IP로 흉내 낸다
// (로컬 workerd는 이 헤더를 그대로 넘긴다. 운영에서는 Cloudflare가 덮어쓴다).
// 실행할 때마다 문서용 IP 대역(2001:db8::/32)에서 새 주소를 골라 이전 실행의 시도 횟수와 섞이지 않게 한다.
// 판정: 모든 확인이 맞으면 종료 코드 0, 하나라도 어긋나면 그 항목을 출력하고 1.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const [base, persistDir] = process.argv.slice(2);
if (!base || !persistDir) {
  console.error("사용법: node scripts/room-flow.mjs <base-url> <persist-dir>");
  process.exit(2);
}

const SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

// 서버와 같은 임시 D1에 SQL을 실행한다. 값은 이 스크립트가 만든 UUID·16진수·ISO 시각뿐이다.
function sql(command) {
  execFileSync("./node_modules/.bin/wrangler", ["d1", "execute", "DB", "--local", "--persist-to", persistDir, "--command", command], {
    stdio: ["ignore", "ignore", "pipe"],
  });
}

// 만든 시각을 지정한 세션을 넣고 기존 참여자에 잇는다. 쿠키에 넣을 토큰을 돌려준다.
function insertSession(roomId, participantId, createdAt) {
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const hash = createHash("sha256").update(token).digest("hex");
  sql(
    `insert into browser_sessions (id, token_hash, created_at) values ('${id}', '${hash}', '${createdAt}');` +
      `insert into participant_sessions (session_id, room_id, participant_id, created_at) values ('${id}', '${roomId}', '${participantId}', '${createdAt}');`,
  );
  return token;
}

const JOIN_LIMIT = 10;
const CREATE_LIMIT = 10;
const ROOM_KEYS = ["room", "me", "participants", "code"];

function fakeIp() {
  const hex = randomBytes(8).toString("hex").match(/.{4}/g);
  return `2001:db8:${hex.slice(0, 6).join(":")}`;
}

class Browser {
  constructor(label, ip = fakeIp()) {
    this.label = label;
    this.ip = ip;
    this.cookies = new Map();
  }

  async request(method, path, { body, headers = {} } = {}) {
    const h = { "CF-Connecting-IP": this.ip, ...headers };
    if (this.cookies.size) h.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (body !== undefined && !h["Content-Type"]) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, {
      method,
      headers: h,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const setCookies = res.headers.getSetCookie();
    for (const raw of setCookies) {
      const [pair] = raw.split(";");
      const i = pair.indexOf("=");
      this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, json, text, setCookies, headers: res.headers };
  }

  create(name) {
    return this.request("POST", "/api/rooms", { body: { name } });
  }
  join(code, name, extra = {}) {
    return this.request("POST", "/api/rooms/join", { body: { code, name, ...extra } });
  }
  room(id) {
    return this.request("GET", `/api/rooms/${id}`);
  }
  myRooms() {
    return this.request("GET", "/api/me/rooms");
  }
}

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`ok    ${label}`);
  } else {
    failures++;
    console.log(`FAIL  ${label}${detail === undefined ? "" : ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`);
  }
}

// 거절 응답에 방·참여자 데이터가 섞이지 않았는지 본다.
function noRoomData(res) {
  return res.json !== undefined && ROOM_KEYS.every((k) => !(k in res.json)) && res.setCookies.length === 0;
}

function otherCode(code) {
  return String((Number(code) + 1 + Math.floor(Math.random() * 1000)) % 100_000_000).padStart(8, "0");
}

// 1. 방 만들기와 코드 발급
const host = new Browser("방장 브라우저");
const created = await host.create("방장");
check("방 만들기 → 201", created.status === 201, created.text);
const room = created.json?.room;
check("입장 코드는 숫자 8자리", /^[0-9]{8}$/.test(room?.code ?? ""), room);
check("만든 사람은 방장 참여자", created.json?.me?.role === "owner" && created.json?.participants?.length === 1, created.json);
const cookie = created.setCookies[0] ?? "";
check("세션 쿠키는 HttpOnly·SameSite=Lax", /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie), cookie.replace(/=[^;]+/, "=…"));
check("API 응답은 캐시하지 않는다", created.headers.get("Cache-Control") === "no-store");

const hostView = await host.room(room.id);
check("방장이 방 상태를 읽는다", hostView.status === 200 && hostView.json?.room?.code === room.code, hostView.text);
const hostRooms = await host.myRooms();
check("방장 브라우저의 참여 목록에 방이 있다", hostRooms.json?.rooms?.some((r) => r.id === room.id), hostRooms.text);

// 2. 세션 없이, 잘못된 코드로는 데이터를 받지 못한다
const stranger = new Browser("모르는 브라우저");
const noSession = await stranger.room(room.id);
check("세션 없는 방 조회 → 404, 데이터 없음", noSession.status === 404 && noRoomData(noSession), noSession.text);
const forged = new Browser("위조 쿠키");
forged.cookies.set("tadak_session", randomBytes(32).toString("base64url"));
const forgedView = await forged.room(room.id);
check("모르는 세션 토큰으로 방 조회 → 404", forgedView.status === 404 && noRoomData(forgedView), forgedView.text);
const emptyRooms = await stranger.myRooms();
check("세션 없는 참여 목록은 비어 있다", emptyRooms.status === 200 && emptyRooms.json?.rooms?.length === 0, emptyRooms.text);

const guest = new Browser("친구 브라우저");
const wrong = await guest.join(otherCode(room.code), "친구");
check("잘못된 코드 → 404 code_not_found, 데이터·쿠키 없음", wrong.status === 404 && wrong.json?.error === "code_not_found" && noRoomData(wrong), wrong.text);
const malformed = await guest.join("1234", "친구");
check("형식이 틀린 코드 → 400 invalid_code", malformed.status === 400 && malformed.json?.error === "invalid_code" && noRoomData(malformed), malformed.text);
const guestBefore = await guest.room(room.id);
check("거절당한 브라우저는 방을 읽지 못한다", guestBefore.status === 404, guestBefore.text);

// 3. 다른 브라우저에서 코드로 입장, 같은 브라우저에서 재방문
const joined = await guest.join(room.code, "친구");
check("맞는 코드로 입장 → 201 새 참여자", joined.status === 201 && joined.json?.rejoined === false && joined.json?.me?.role === "member", joined.text);
check("입장하면 세션 쿠키를 받는다", joined.setCookies.length === 1);
check("입장한 방이 만든 방과 같다", joined.json?.room?.id === room.id);
const guestId = joined.json?.me?.id;
const hostAfter = await host.room(room.id);
check("방장 화면에서 참여자 2명", hostAfter.json?.participants?.length === 2, hostAfter.json?.participants);

const rejoin = await guest.join(room.code, "다른이름");
check("같은 브라우저에서 코드 재입력 → 기존 참여자로 이어짐", rejoin.status === 200 && rejoin.json?.rejoined === true && rejoin.json?.me?.id === guestId && rejoin.json?.me?.name === "친구", rejoin.text);
const revisit = await guest.room(room.id);
check("같은 브라우저에서 방 다시 열기 → 기존 참여자", revisit.status === 200 && revisit.json?.me?.id === guestId, revisit.text);
check("재방문해도 참여자가 늘지 않는다", revisit.json?.participants?.length === 2, revisit.json?.participants);
const guestRooms = await guest.myRooms();
check("친구 브라우저의 참여 목록에 방이 있다", guestRooms.json?.rooms?.length === 1 && guestRooms.json.rooms[0].id === room.id, guestRooms.text);

// 3-1. 세션 유효기간(365일): 서버가 만든 시각으로 판정한다. 쿠키가 남아 있어도 만료된 세션은 방 데이터를 받지 못한다
const now = Date.now();
const almostExpired = insertSession(room.id, guestId, new Date(now - SESSION_MAX_AGE_MS + 120_000).toISOString());
const justExpired = insertSession(room.id, guestId, new Date(now - SESSION_MAX_AGE_MS - 1_000).toISOString());
const oldBrowser = new Browser("만료 2분 전 세션");
oldBrowser.cookies.set("tadak_session", almostExpired);
const oldView = await oldBrowser.room(room.id);
check("유효기간이 2분 남은 세션 → 같은 참여자로 방을 읽는다", oldView.status === 200 && oldView.json?.me?.id === guestId, oldView.text);
const expiredBrowser = new Browser("만료 1초 지난 세션");
expiredBrowser.cookies.set("tadak_session", justExpired);
const expiredView = await expiredBrowser.room(room.id);
check("유효기간이 1초 지난 세션 → 404, 데이터 없음", expiredView.status === 404 && noRoomData(expiredView), expiredView.text);
const expiredRooms = await expiredBrowser.myRooms();
check("만료된 세션의 참여 목록은 비어 있다", expiredRooms.status === 200 && expiredRooms.json?.rooms?.length === 0, expiredRooms.text);
const expiredJoin = await expiredBrowser.join(room.code, "새로");
check(
  "만료된 세션으로 코드 입장 → 기존 참여자가 아닌 새 참여자와 새 세션 쿠키",
  expiredJoin.status === 201 && expiredJoin.json?.rejoined === false && expiredJoin.json?.me?.id !== guestId && expiredJoin.setCookies.length === 1,
  expiredJoin.text,
);
const renewedView = await expiredBrowser.room(room.id);
check("새 세션으로는 새 참여자로 방을 읽는다", renewedView.status === 200 && renewedView.json?.me?.id === expiredJoin.json?.me?.id, renewedView.text);

// 4. 요청이 보낸 참여자 ID는 신원이 되지 않는다
const impostor = new Browser("사칭 브라우저");
const impostorJoin = await impostor.join(room.code, "사칭", { participantId: created.json.me.id, role: "owner" });
check("본문의 participantId·role을 무시하고 새 member로 입장", impostorJoin.status === 201 && impostorJoin.json?.me?.id !== created.json.me.id && impostorJoin.json?.me?.role === "member", impostorJoin.json?.me);
const impostorView = await impostor.request("GET", `/api/rooms/${room.id}`, { headers: { "X-Participant-Id": created.json.me.id } });
check("헤더로 보낸 참여자 ID도 무시", impostorView.json?.me?.id === impostorJoin.json?.me?.id, impostorView.json?.me);

// 5. 다른 방 데이터 접근 거절
const other = new Browser("다른 방 방장");
const otherRoom = await other.create("다른방장");
check("다른 방 만들기 → 201, 코드가 다르다", otherRoom.status === 201 && otherRoom.json?.room?.code !== room.code, otherRoom.text);
for (const [who, b] of [["친구", guest], ["방장", host]]) {
  const res = await b.room(otherRoom.json.room.id);
  check(`${who} 세션으로 다른 방 조회 → 404, 데이터 없음`, res.status === 404 && noRoomData(res), res.text);
}
const reverse = await other.room(room.id);
check("다른 방 방장 세션으로 첫 방 조회 → 404", reverse.status === 404 && noRoomData(reverse), reverse.text);
const fakeId = await host.room(randomUUID());
check("없는 방 ID → 404 (권한 없음과 같은 응답)", fakeId.status === 404 && fakeId.json?.error === noSession.json?.error, fakeId.text);
for (const bad of ["%E0%A4%A", room.id.toUpperCase(), `${room.id}x`]) {
  const res = await host.room(bad);
  check(`방 ID 모양이 아닌 API 경로(${bad.slice(0, 12)}…) → 404, 데이터 없음`, res.status === 404 && noRoomData(res), res.text);
}

// 6. 같은 출처 JSON만 받는다
const crossSite = await guest.request("POST", "/api/rooms/join", { body: { code: room.code, name: "x" }, headers: { Origin: "https://evil.example" } });
check("다른 출처의 입장 요청 → 403", crossSite.status === 403 && noRoomData(crossSite), crossSite.text);
const formPost = await new Browser("폼").request("POST", "/api/rooms", { body: "name=x", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
check("JSON이 아닌 방 만들기 요청 → 400", formPost.status === 400, formPost.text);
const badName = await new Browser("빈 이름").create("   ");
check("빈 이름으로 방 만들기 → 400 invalid_name", badName.status === 400 && badName.json?.error === "invalid_name", badName.text);

// 7. 입장 시도 제한: IP마다 10분에 틀린 코드 10번. 맞는 코드는 세지 않는다
const attacker = new Browser("틀린 코드를 계속 넣는 브라우저");
const statuses = [];
for (let i = 0; i < JOIN_LIMIT; i++) statuses.push((await attacker.join(otherCode(room.code), "공격")).status);
check(`틀린 코드 ${JOIN_LIMIT}번까지는 404`, statuses.every((s) => s === 404), statuses);
const blocked = await attacker.join(otherCode(room.code), "공격");
check(`${JOIN_LIMIT + 1}번째 → 429와 Retry-After`, blocked.status === 429 && Number(blocked.headers.get("Retry-After")) > 0 && blocked.json?.retryAfterSeconds > 0 && noRoomData(blocked), blocked.text);
const blockedRight = await attacker.join(room.code, "공격");
check("제한에 걸린 뒤에는 맞는 코드도 429 (데이터 없음)", blockedRight.status === 429 && noRoomData(blockedRight), blockedRight.text);
const otherIp = await new Browser("다른 IP").join(room.code, "다른IP");
check("다른 IP의 입장은 영향받지 않는다", otherIp.status === 201, otherIp.text);

const sharedIp = fakeIp();
const family = new Browser("같은 와이파이 1", sharedIp);
for (let i = 0; i < JOIN_LIMIT - 1; i++) await family.join(otherCode(room.code), "가족");
const familyJoins = [];
for (let i = 0; i < 3; i++) familyJoins.push((await new Browser(`같은 와이파이 ${i + 2}`, sharedIp).join(room.code, `가족${i}`)).status);
check("틀린 코드 9번 뒤에도 맞는 코드 입장은 성공하고 세지 않는다", familyJoins.every((s) => s === 201), familyJoins);
const tenth = await family.join(otherCode(room.code), "가족");
const eleventh = await family.join(otherCode(room.code), "가족");
check("같은 IP의 10번째 틀린 코드는 404, 11번째는 429", tenth.status === 404 && eleventh.status === 429, [tenth.status, eleventh.status]);

// 8. 방 만들기 제한과 코드 고유성
const maker = new Browser("방을 많이 만드는 브라우저");
const codes = [];
for (let i = 0; i < CREATE_LIMIT; i++) {
  const res = await maker.create(`방장${i}`);
  if (res.status === 201) codes.push(res.json.room.code);
}
check(`한 IP에서 방 ${CREATE_LIMIT}개까지 만든다`, codes.length === CREATE_LIMIT, codes.length);
check("발급된 코드는 모두 숫자 8자리이고 서로 다르다", codes.every((c) => /^[0-9]{8}$/.test(c)) && new Set([...codes, room.code, otherRoom.json.room.code]).size === codes.length + 2, codes);
const tooMany = await maker.create("초과");
check(`${CREATE_LIMIT + 1}번째 방 만들기 → 429`, tooMany.status === 429, tooMany.text);
const makerRooms = await maker.myRooms();
check("한 브라우저가 여러 방에 참여할 수 있다", makerRooms.json?.rooms?.length === CREATE_LIMIT, makerRooms.json?.rooms?.length);

if (failures) {
  console.log(`방 여정 점검 실패: ${failures}개`);
  process.exit(1);
}
console.log("방 여정 점검 모두 통과");
