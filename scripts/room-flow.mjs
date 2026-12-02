#!/usr/bin/env node
// 방 만들기·입장·개인 코드 재입장 API 여정과 권한 경계 점검: node scripts/room-flow.mjs <base-url> <persist-dir>
// smoke.sh가 임시 D1(persist-dir)에 서버를 띄운 뒤 실행한다. 세션 만료는 그 임시 D1에 만든 시각이 오래된 세션을 직접 넣어 확인한다. 브라우저마다 쿠키 저장소를 따로 두고, 클라이언트 IP는 CF-Connecting-IP로 흉내 낸다
// (로컬 workerd는 이 헤더를 그대로 넘긴다. 운영에서는 Cloudflare가 덮어쓴다).
// 실행할 때마다 문서용 IP 대역(2001:db8::/32)에서 새 주소를 골라 이전 실행의 시도 횟수와 섞이지 않게 한다.
// 판정: 모든 확인이 맞으면 종료 코드 0, 하나라도 어긋나면 그 항목을 출력하고 1.
// 개인 코드는 임시 D1에서만 쓰는 시험용 값이지만 출력(CI 로그)에는 남기지 않는다: 실패 내용의 XXXX-XXXX-XXXX 모양은 가린다.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const [base, persistDir] = process.argv.slice(2);
if (!base || !persistDir) {
  console.error("사용법: node scripts/room-flow.mjs <base-url> <persist-dir>");
  process.exit(2);
}

const SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

// 서버와 같은 임시 D1에 SQL을 실행한다. 값은 이 스크립트가 만든 UUID·16진수·ISO 시각뿐이다.
function sql(command, read = false) {
  const output = execFileSync("./node_modules/.bin/wrangler", ["d1", "execute", "DB", "--local", "--persist-to", persistDir, "--json", "--command", command], {
    stdio: ["ignore", read ? "pipe" : "ignore", "pipe"],
  });
  if (read) return JSON.parse(output)[0].results[0];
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

// 0002 마이그레이션 전처럼 개인 코드 없이 참여자와 세션을 넣는다.
function insertLegacyParticipant(roomId) {
  const participantId = randomUUID();
  const now = new Date().toISOString();
  sql(`insert into participants (id, room_id, name, role, joined_at) values ('${participantId}', '${roomId}', '기존', 'member', '${now}');`);
  return { participantId, token: insertSession(roomId, participantId, now) };
}

const JOIN_LIMIT = 10;
const REENTER_LIMIT = 10;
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
  reenter(personalCode, extra = {}) {
    return this.request("POST", "/api/rooms/reenter", { body: { personalCode, ...extra } });
  }
  personalCode(id) {
    return this.request("GET", `/api/rooms/${id}/personal-code`);
  }
}

const PERSONAL_CODE_SHAPE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const PERSONAL_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function randomPersonalCode() {
  const chars = [...randomBytes(12)].map((b) => PERSONAL_CODE_ALPHABET[b % 32]).join("");
  return chars.match(/.{4}/g).join("-");
}

// 거절 응답과 방 응답에 개인 코드가 섞이지 않았는지 본다.
function hasNoPersonalCode(res, ...codes) {
  return codes.every((code) => !res.text.includes(code) && !res.text.includes(code.replace(/-/g, "")));
}

function redact(text) {
  return text.replace(/[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}/g, "XXXX-XXXX-XXXX");
}

let failures = 0;
function check(label, condition, detail) {
  if (condition) {
    console.log(`ok    ${label}`);
  } else {
    failures++;
    console.log(`FAIL  ${label}${detail === undefined ? "" : ` — ${redact(typeof detail === "string" ? detail : JSON.stringify(detail))}`}`);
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

// 3-2. 개인 재입장 코드: 원래 브라우저에서 다시 보고, 다른 브라우저에서 개인 코드 하나로 같은 참여자로 들어간다
const hostCodeRes = await host.personalCode(room.id);
const hostCode = hostCodeRes.json?.personalCode ?? "";
check("방장 브라우저에서 개인 코드 조회 → 200, XXXX-XXXX-XXXX 모양", hostCodeRes.status === 200 && PERSONAL_CODE_SHAPE.test(hostCode), hostCodeRes.text);
check("개인 코드 응답은 캐시하지 않는다", hostCodeRes.headers.get("Cache-Control") === "no-store");
const hostCodeAgain = await host.personalCode(room.id);
check("다시 조회해도 같은 개인 코드", hostCodeAgain.json?.personalCode === hostCode);
const guestCodeRes = await guest.personalCode(room.id);
const guestCode = guestCodeRes.json?.personalCode ?? "";
check("친구 브라우저의 개인 코드는 방장과 다르다", guestCodeRes.status === 200 && PERSONAL_CODE_SHAPE.test(guestCode) && guestCode !== hostCode, guestCodeRes.text);
check("방 입장 코드와 개인 코드는 형식이 다르다", !/^[0-9]{8}$/.test(guestCode.replace(/-/g, "")) && guestCode !== room.code);
for (const [what, res] of [["방 상태", revisit], ["입장 응답", joined], ["참여 목록", guestRooms], ["방 만들기 응답", created]]) {
  check(`${what}에는 개인 코드가 없다`, hasNoPersonalCode(res, guestCode, hostCode));
}
const noSessionCode = await stranger.personalCode(room.id);
check("세션 없는 개인 코드 조회 → 404, 코드·데이터 없음", noSessionCode.status === 404 && noRoomData(noSessionCode) && hasNoPersonalCode(noSessionCode, guestCode, hostCode), noSessionCode.text);
const forgedCode = await forged.personalCode(room.id);
check("모르는 세션 토큰으로 개인 코드 조회 → 404", forgedCode.status === 404 && hasNoPersonalCode(forgedCode, guestCode, hostCode), forgedCode.text);

const phone = new Browser("친구의 새 휴대폰");
const phoneBefore = await phone.room(room.id);
check("새 휴대폰은 처음에 방을 읽지 못한다", phoneBefore.status === 404);
const countBefore = (await host.room(room.id)).json?.participants?.length;
const reentered = await phone.reenter(guestCode);
check(
  "개인 코드만 가진 새 휴대폰 → 200, 서버가 방과 기존 친구 참여자를 찾아 이음",
  reentered.status === 200 && reentered.json?.rejoined === true && reentered.json?.me?.id === guestId && reentered.json?.me?.name === "친구",
  reentered.text,
);
check("재입장 응답의 방이 개인 코드 주인의 방이다", reentered.json?.room?.id === room.id);
check("재입장한 새 휴대폰은 새 세션 쿠키를 받는다", reentered.setCookies.length === 1 && /HttpOnly/i.test(reentered.setCookies[0]));
check("재입장 응답에는 개인 코드가 없다", hasNoPersonalCode(reentered, guestCode, hostCode));
const phoneView = await phone.room(room.id);
check("새 휴대폰에서 방 다시 열기 → 같은 참여자", phoneView.status === 200 && phoneView.json?.me?.id === guestId, phoneView.text);
check("재입장해도 참여자가 늘지 않는다", phoneView.json?.participants?.length === countBefore, phoneView.json?.participants);
const phoneCode = await phone.personalCode(room.id);
check("새 휴대폰에서도 같은 개인 코드를 다시 본다", phoneCode.status === 200 && phoneCode.json?.personalCode === guestCode);
const guestStill = await guest.room(room.id);
check("원래 브라우저도 그대로 같은 참여자다", guestStill.status === 200 && guestStill.json?.me?.id === guestId);
const phoneRooms = await phone.myRooms();
check("새 휴대폰의 참여 목록에 방이 있다", phoneRooms.json?.rooms?.some((r) => r.id === room.id && r.me.id === guestId), phoneRooms.text);
const phoneAgain = await phone.reenter(guestCode);
check("같은 브라우저에서 다시 재입장 → 쿠키 없이 같은 참여자", phoneAgain.status === 200 && phoneAgain.json?.me?.id === guestId && phoneAgain.setCookies.length === 0, phoneAgain.text);

const typed = await new Browser("손으로 친 개인 코드").reenter(` ${guestCode.replace(/-/g, "").toLowerCase()} `);
check("소문자·하이픈 없이 친 개인 코드도 받는다", typed.status === 200 && typed.json?.me?.id === guestId, typed.text);
const hostPhone = new Browser("방장의 새 휴대폰");
const hostReentered = await hostPhone.reenter(hostCode);
check("방장 개인 코드로 재입장 → 방장 참여자(owner)", hostReentered.status === 200 && hostReentered.json?.me?.id === created.json.me.id && hostReentered.json?.me?.role === "owner", hostReentered.text);

// 방 입장 코드만으로는 기존 참여자가 될 수 없다
const sameName = new Browser("같은 이름을 쓰는 다른 사람");
const sameNameJoin = await sameName.join(room.code, "친구");
check("입장 코드 + 같은 이름으로 입장 → 기존 친구가 아닌 새 참여자", sameNameJoin.status === 201 && sameNameJoin.json?.me?.id !== guestId && sameNameJoin.json?.rejoined === false, sameNameJoin.json?.me);
const codeOnly = await new Browser("개인 코드 없음").reenter(undefined);
check("개인 코드 없이 재입장 → 400 invalid_personal_code, 데이터 없음", codeOnly.status === 400 && codeOnly.json?.error === "invalid_personal_code" && noRoomData(codeOnly), codeOnly.text);
const roomCodeAsPersonal = await new Browser("입장 코드를 개인 코드 자리에").reenter(room.code);
check("방 입장 코드만으로 재입장 → 400 invalid_personal_code, 데이터·쿠키 없음", roomCodeAsPersonal.status === 400 && roomCodeAsPersonal.json?.error === "invalid_personal_code" && noRoomData(roomCodeAsPersonal), roomCodeAsPersonal.text);
const roomCodeWithName = await new Browser("입장 코드 + 이름").reenter(undefined, { roomCode: room.code, code: room.code, name: "친구" });
check("방 입장 코드 + 이름을 재입장에 보내도 → 400", roomCodeWithName.status === 400 && noRoomData(roomCodeWithName), roomCodeWithName.text);
const byId = await new Browser("참여자 ID로").reenter(randomPersonalCode(), { participantId: guestId });
check("본문의 participantId로는 재입장하지 못한다 → 404", byId.status === 404 && byId.json?.error === "personal_code_not_found" && noRoomData(byId), byId.text);
const wrongPersonal = await new Browser("틀린 개인 코드").reenter(randomPersonalCode());
check("틀린 개인 코드 → 404 personal_code_not_found, 데이터·쿠키 없음", wrongPersonal.status === 404 && wrongPersonal.json?.error === "personal_code_not_found" && noRoomData(wrongPersonal), wrongPersonal.text);
const ignoredRoomCode = await new Browser("다른 방 코드를 함께 보냄").reenter(guestCode, { roomCode: otherCode(room.code) });
check("본문의 roomCode는 쓰지 않는다: 개인 코드 주인의 방·참여자로 이어짐", ignoredRoomCode.status === 200 && ignoredRoomCode.json?.room?.id === room.id && ignoredRoomCode.json?.me?.id === guestId, ignoredRoomCode.text);
const crossSiteReenter = await new Browser("다른 출처").request("POST", "/api/rooms/reenter", {
  body: { personalCode: guestCode },
  headers: { Origin: "https://evil.example" },
});
check("다른 출처의 재입장 요청 → 403", crossSiteReenter.status === 403 && noRoomData(crossSiteReenter), crossSiteReenter.text);

// 기존 멤버십 충돌: 이 브라우저가 그 방에 이미 다른 참여자로 들어와 있으면 연결을 바꾸지 않고 409로 알린다
const accidental = new Browser("실수로 새로 들어간 휴대폰");
const accidentalJoin = await accidental.join(room.code, "친구2");
const conflict = await accidental.reenter(guestCode);
check(
  "다른 참여자로 이어진 브라우저에 다른 개인 코드 → 409 personal_code_conflict, 데이터·쿠키 없음",
  accidentalJoin.status === 201 && conflict.status === 409 && conflict.json?.error === "personal_code_conflict" && noRoomData(conflict),
  conflict.text,
);
const accidentalAfter = await accidental.room(room.id);
check("충돌 뒤에도 그 브라우저는 원래 연결(친구2) 그대로", accidentalAfter.status === 200 && accidentalAfter.json?.me?.id === accidentalJoin.json?.me?.id, accidentalAfter.json?.me);
const accidentalCode = await accidental.personalCode(room.id);
check("충돌 뒤에도 그 브라우저의 개인 코드는 자기(친구2) 것", accidentalCode.status === 200 && accidentalCode.json?.personalCode !== guestCode && PERSONAL_CODE_SHAPE.test(accidentalCode.json?.personalCode ?? ""));
const hostConflict = await host.reenter(guestCode);
check("방장 브라우저에 친구 개인 코드 → 409", hostConflict.status === 409 && hostConflict.json?.error === "personal_code_conflict", hostConflict.text);
const hostAfterConflict = await host.room(room.id);
check("충돌 뒤에도 방장 브라우저는 방장(owner) 그대로", hostAfterConflict.json?.me?.id === created.json.me.id && hostAfterConflict.json?.me?.role === "owner", hostAfterConflict.json?.me);
const guestStillAfter = await guest.room(room.id);
check("충돌 시도는 개인 코드 주인의 원래 브라우저에도 영향이 없다", guestStillAfter.json?.me?.id === guestId);
const ownAgain = await host.reenter(hostCode);
check("같은 참여자로 이어진 브라우저에 자기 개인 코드 → 200 그대로", ownAgain.status === 200 && ownAgain.json?.me?.id === created.json.me.id && ownAgain.setCookies.length === 0, ownAgain.text);

// 기존 멤버십: 코드를 모르는 세션(상자 없음)과 0002 마이그레이션 전 참여자(코드 없음)
const boxless = new Browser("개인 코드를 모르는 세션");
boxless.cookies.set("tadak_session", almostExpired);
const boxlessCode = await boxless.personalCode(room.id);
check(
  "코드를 받은 적 없는 세션의 개인 코드 조회 → 409 personal_code_unavailable (새로 발급하지 않음)",
  boxlessCode.status === 409 && boxlessCode.json?.error === "personal_code_unavailable" && hasNoPersonalCode(boxlessCode, guestCode),
  boxlessCode.text,
);
const guestCodeAfter = await guest.personalCode(room.id);
check("그 뒤에도 원래 개인 코드는 그대로다", guestCodeAfter.json?.personalCode === guestCode);

const legacyRoom = (await new Browser("오래된 방의 방장").create("기존 방장")).json.room;
const legacy = insertLegacyParticipant(legacyRoom.id);
const legacyBrowser = new Browser("코드 없이 들어온 기존 참여자");
legacyBrowser.cookies.set("tadak_session", legacy.token);
const legacyCode = await legacyBrowser.personalCode(legacyRoom.id);
const legacyCodeValue = legacyCode.json?.personalCode ?? "";
check("코드가 없던 기존 참여자는 처음 조회할 때 개인 코드를 받는다", legacyCode.status === 200 && PERSONAL_CODE_SHAPE.test(legacyCodeValue), legacyCode.text);
const legacyAgain = await legacyBrowser.personalCode(legacyRoom.id);
check("기존 참여자의 개인 코드도 다시 조회하면 같다", legacyAgain.json?.personalCode === legacyCodeValue);
const legacyReenter = await new Browser("기존 참여자의 새 휴대폰").reenter(legacyCodeValue);
check("기존 참여자도 받은 개인 코드로 재입장한다", legacyReenter.status === 200 && legacyReenter.json?.me?.id === legacy.participantId, legacyReenter.text);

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
const otherHostCode = (await other.personalCode(otherRoom.json.room.id)).json?.personalCode ?? "";
check("다른 방 방장도 자기 개인 코드를 받는다", PERSONAL_CODE_SHAPE.test(otherHostCode));
for (const [who, b] of [["친구", guest], ["새 휴대폰", phone]]) {
  const res = await b.personalCode(otherRoom.json.room.id);
  check(`${who} 세션으로 다른 방 개인 코드 조회 → 404, 코드 없음`, res.status === 404 && hasNoPersonalCode(res, otherHostCode), res.text);
}
const otherCodeFromFirst = await other.personalCode(room.id);
check("다른 방 방장 세션으로 첫 방 개인 코드 조회 → 404", otherCodeFromFirst.status === 404 && hasNoPersonalCode(otherCodeFromFirst, guestCode, hostCode), otherCodeFromFirst.text);
const otherPhone = new Browser("다른 방 방장의 새 휴대폰");
const otherViaCode = await otherPhone.reenter(otherHostCode);
check("다른 방 개인 코드 → 그 다른 방과 그 방장으로만 이어짐", otherViaCode.status === 200 && otherViaCode.json?.room?.id === otherRoom.json.room.id && otherViaCode.json?.me?.role === "owner", otherViaCode.text);
const otherPhoneFirst = await otherPhone.room(room.id);
check("다른 방 개인 코드로 이어진 브라우저는 첫 방을 읽지 못한다", otherPhoneFirst.status === 404 && noRoomData(otherPhoneFirst), otherPhoneFirst.text);

const phoneOther = await phone.room(otherRoom.json.room.id);
check("재입장한 새 휴대폰도 다른 방은 읽지 못한다", phoneOther.status === 404 && noRoomData(phoneOther), phoneOther.text);
const reverse = await other.room(room.id);
check("다른 방 방장 세션으로 첫 방 조회 → 404", reverse.status === 404 && noRoomData(reverse), reverse.text);
const fakeId = await host.room(randomUUID());
check("없는 방 ID → 404 (권한 없음과 같은 응답)", fakeId.status === 404 && fakeId.json?.error === noSession.json?.error, fakeId.text);
for (const bad of ["%E0%A4%A", room.id.toUpperCase(), `${room.id}x`]) {
  const res = await host.room(bad);
  check(`방 ID 모양이 아닌 API 경로(${bad.slice(0, 12)}…) → 404, 데이터 없음`, res.status === 404 && noRoomData(res), res.text);
}

// 5-1. 다른 방 개인 코드와 이 브라우저의 기존 연결
// 이 브라우저의 다른 방 연결은 유지된다: 첫 방 친구로 이어진 새 휴대폰이 다른 방 방장 개인 코드를 넣는다(빈 자리라 이어짐)
const phoneToOther = await phone.reenter(otherHostCode);
check("첫 방에 이어진 브라우저가 다른 방 개인 코드 → 다른 방에 새로 이어짐", phoneToOther.status === 200 && phoneToOther.json?.room?.id === otherRoom.json.room.id, phoneToOther.text);
const phoneFirstKept = await phone.room(room.id);
check("그 브라우저의 첫 방 연결(친구)은 그대로", phoneFirstKept.status === 200 && phoneFirstKept.json?.me?.id === guestId, phoneFirstKept.json?.me);
const phoneBothRooms = await phone.myRooms();
check("참여 목록에 두 방이 각자의 참여자로 있다", phoneBothRooms.json?.rooms?.length === 2 && phoneBothRooms.json.rooms.some((r) => r.id === room.id && r.me.id === guestId) && phoneBothRooms.json.rooms.some((r) => r.id === otherRoom.json.room.id && r.me.role === "owner"), phoneBothRooms.text);
const otherConflict = await other.reenter(guestCode);
const otherKept = await other.room(otherRoom.json.room.id);
check("다른 방 방장 브라우저가 첫 방 친구 개인 코드 → 첫 방에 새로 이어지고 자기 방 방장 연결은 그대로", otherConflict.status === 200 && otherConflict.json?.room?.id === room.id && otherKept.json?.me?.role === "owner", [otherConflict.status, otherKept.json?.me]);

// 공유 방 입장 코드가 바뀐 뒤(#11의 코드 교체를 DB에서 흉내 낸다): 이전 입장 코드로는 새 입장이 안 되고, 개인 코드 재입장은 된다
const oldOtherCode = otherRoom.json.room.code;
const newOtherCode = otherCode(oldOtherCode);
sql(`update rooms set code = '${newOtherCode}' where id = '${otherRoom.json.room.id}';`);
const oldCodeJoin = await new Browser("이전 입장 코드").join(oldOtherCode, "늦은친구");
check("바뀐 뒤 이전 입장 코드로 새 입장 → 404", oldCodeJoin.status === 404 && noRoomData(oldCodeJoin), oldCodeJoin.text);
const afterChange = await new Browser("코드가 바뀐 뒤 방장의 새 브라우저").reenter(otherHostCode);
check("입장 코드가 바뀐 뒤에도 개인 코드만으로 재입장 → 같은 방장, 새 입장 코드가 보임", afterChange.status === 200 && afterChange.json?.me?.role === "owner" && afterChange.json?.room?.code === newOtherCode, afterChange.text);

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
const otherIp = await new Browser("다른 IP").join(newOtherCode, "다른IP");
check("다른 IP의 입장은 영향받지 않는다", otherIp.status === 201, otherIp.text);

const sharedIp = fakeIp();
const family = new Browser("같은 와이파이 1", sharedIp);
for (let i = 0; i < JOIN_LIMIT - 1; i++) await family.join(otherCode(room.code), "가족");
const familyJoins = [];
for (let i = 0; i < 3; i++) familyJoins.push((await new Browser(`같은 와이파이 ${i + 2}`, sharedIp).join(newOtherCode, `가족${i}`)).status);
check("틀린 코드 9번 뒤에도 맞는 코드 입장은 성공하고 세지 않는다", familyJoins.every((s) => s === 201), familyJoins);
const tenth = await family.join(otherCode(room.code), "가족");
const eleventh = await family.join(otherCode(room.code), "가족");
check("같은 IP의 10번째 틀린 코드는 404, 11번째는 429", tenth.status === 404 && eleventh.status === 429, [tenth.status, eleventh.status]);

// 7-1. 개인 코드 재입장 시도 제한: IP마다 10분에 틀린 개인 코드 10번. 맞는 코드는 세지 않는다
const guesser = new Browser("개인 코드를 맞혀 보는 브라우저");
const guesses = [];
for (let i = 0; i < REENTER_LIMIT; i++) guesses.push((await guesser.reenter(randomPersonalCode())).status);
check(`틀린 개인 코드 ${REENTER_LIMIT}번까지는 404`, guesses.every((s) => s === 404), guesses);
const guessBlocked = await guesser.reenter(randomPersonalCode());
check(
  `${REENTER_LIMIT + 1}번째 → 429와 Retry-After, 데이터 없음`,
  guessBlocked.status === 429 && Number(guessBlocked.headers.get("Retry-After")) > 0 && guessBlocked.json?.retryAfterSeconds > 0 && noRoomData(guessBlocked),
  guessBlocked.text,
);
const guessRight = await guesser.reenter(guestCode);
check("제한에 걸린 뒤에는 맞는 개인 코드도 429", guessRight.status === 429 && noRoomData(guessRight), guessRight.text);
const guesserOther = await new Browser("다른 IP의 재입장").reenter(guestCode);
check("다른 IP의 재입장은 영향받지 않는다", guesserOther.status === 200 && guesserOther.json?.me?.id === guestId, guesserOther.text);

const reenterIp = fakeIp();
const sharedReenter = new Browser("같은 와이파이 재입장 1", reenterIp);
for (let i = 0; i < REENTER_LIMIT - 1; i++) await sharedReenter.reenter(randomPersonalCode());
const rightReenters = [];
for (let i = 0; i < 3; i++) rightReenters.push((await new Browser(`같은 와이파이 재입장 ${i + 2}`, reenterIp).reenter(guestCode)).status);
check("틀린 개인 코드 9번 뒤에도 맞는 재입장은 성공하고 세지 않는다", rightReenters.every((s) => s === 200), rightReenters);
const tenthGuess = await sharedReenter.reenter(randomPersonalCode());
const eleventhGuess = await sharedReenter.reenter(randomPersonalCode());
check("같은 IP의 10번째 틀린 개인 코드는 404, 11번째는 429", tenthGuess.status === 404 && eleventhGuess.status === 429, [tenthGuess.status, eleventhGuess.status]);

const roomCodeGuesser = new Browser("재입장 칸에 숫자를 넣는 브라우저");
const roomCodeGuesses = [];
for (let i = 0; i < REENTER_LIMIT + 2; i++) roomCodeGuesses.push((await roomCodeGuesser.reenter(otherCode(room.code))).status);
check("숫자 8자리(방 입장 코드 모양)는 재입장에서 늘 400이고 방이 있는지 알려 주지 않는다", roomCodeGuesses.every((s) => s === 400), roomCodeGuesses);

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
const makerCodes = [];
for (const r of (await maker.myRooms()).json?.rooms ?? []) makerCodes.push((await maker.personalCode(r.id)).json?.personalCode);
check("여러 방에서 발급된 개인 코드는 모두 서로 다르다", makerCodes.every((c) => PERSONAL_CODE_SHAPE.test(c ?? "")) && new Set([...makerCodes, guestCode, hostCode, otherHostCode]).size === makerCodes.length + 3);
const makerRooms = await maker.myRooms();
check("한 브라우저가 여러 방에 참여할 수 있다", makerRooms.json?.rooms?.length === CREATE_LIMIT, makerRooms.json?.rooms?.length);

// 9. 마지막 자리와 기존 초과 방. 초대 링크도 화면에서 같은 join 요청을 보낸다.
const capacityHost = new Browser("정원 검증 방장");
const capacity = (await capacityHost.create("정원 방장")).json;
const { id: capacityId, code: capacityCode } = capacity.room;
for (let i = 2; i <= 5; i++) {
  const entry = await new Browser(`참여자 ${i}`).join(capacityCode, `참여자 ${i}`);
  check(`${i}번째 참여자 입장 → 201`, entry.status === 201 && entry.json?.participants?.length === i, entry.status);
}
const contenders = Array.from({ length: 4 }, (_, i) => new Browser(`마지막 자리 후보 ${i}`));
const beforeLastSeat = sql("select count(*) as sessions from browser_sessions", true);
const lastSeat = await Promise.all(contenders.map((device) => device.join(capacityCode, device.label)));
const winnerIndex = lastSeat.findIndex(({ status }) => status === 201);
const winner = lastSeat[winnerIndex];
check("마지막 자리 동시 요청 → 6번째만 201, 나머지는 409 room_full (데이터·쿠키 없음)",
  lastSeat.filter(({ status }) => status === 201).length === 1 && winner?.json?.participants?.length === 6
  && lastSeat.every((entry, i) => i === winnerIndex || (entry.status === 409 && entry.json?.error === "room_full" && noRoomData(entry))),
  lastSeat.map(({ status }) => status),
);
const counts = () => sql(`select
  (select count(*) from participants where room_id = '${capacityId}') as people,
  (select count(*) from participants where room_id = '${capacityId}' and personal_code_hash is not null) as codes,
  (select count(*) from participant_sessions where room_id = '${capacityId}') as links,
  (select count(*) from browser_sessions) as sessions`, true);
const fullRows = counts();
check("정원 경합 뒤 참여자·개인 코드·방 연결 각 6개, 새 브라우저 세션 한 개만 추가",
  fullRows.people === 6 && fullRows.codes === 6 && fullRows.links === 6 && fullRows.sessions === beforeLastSeat.sessions + 1, fullRows);
const late = new Browser("일곱 번째");
const lateEntry = await late.join(capacityCode, "늦은 친구");
const fromOtherRoom = await other.join(capacityCode, "다른 방 참여자");
check("만석에서 별도 신규 입장 → 409, 참여자·세션·개인 코드·연결 행 증가 없음",
  lateEntry.status === 409 && lateEntry.json?.error === "room_full" && noRoomData(lateEntry)
  && fromOtherRoom.status === 409 && fromOtherRoom.json?.error === "room_full" && noRoomData(fromOtherRoom)
  && (await other.room(otherRoom.json.room.id)).json?.me?.id === otherRoom.json.me.id
  && JSON.stringify(counts()) === JSON.stringify(fullRows), lateEntry.status);
const winnerId = winner.json.me.id;
const winnerCode = (await contenders[winnerIndex].personalCode(capacityId)).json?.personalCode;
const sameDevice = await contenders[winnerIndex].join(capacityCode, "다른 이름");
const anotherDevice = await new Browser("만석 다른 기기").reenter(winnerCode);
check("만석에서도 같은 브라우저와 새 브라우저의 개인 코드로 같은 참여자 재입장",
  [sameDevice, anotherDevice].every((entry) => entry.status === 200 && entry.json?.rejoined
    && entry.json?.me?.id === winnerId && entry.json?.participants?.length === 6));

const { participantId: extraId } = insertLegacyParticipant(capacityId);
const over = await contenders[winnerIndex].join(capacityCode, "다른 이름");
const overReentry = await new Browser("초과 방 다른 기기").reenter(winnerCode);
check("기존 7명 방은 목록과 참여자를 보존하고 코드·개인 코드 재입장 허용",
  [over, overReentry].every((entry) => entry.status === 200 && entry.json?.me?.id === winnerId
    && entry.json?.participants?.length === 7 && entry.json.participants.some(({ id }) => id === extraId)));
const denyOver = await late.join(capacityCode, "늦은 친구");
check("기존 7명 방 새 입장 → 409", denyOver.status === 409 && denyOver.json?.error === "room_full" && noRoomData(denyOver));
const remove = (id) => capacityHost.request("DELETE", `/api/rooms/${capacityId}/participants/${id}`);
const backToSix = await remove(extraId);
const stillFull = await late.join(capacityCode, "늦은 친구");
check("기존 7명 방에서 한 명 내보내도 6명이라 만석", backToSix.json?.participants?.length === 6
  && stillFull.status === 409 && stillFull.json?.error === "room_full" && noRoomData(stillFull));
const backToFive = await remove(winnerId);
const oldPersonal = await new Browser("내보낸 참여자의 개인 코드").reenter(winnerCode);
const replacement = await late.join(capacityCode, "늦은 친구");
check("5명이 되면 신규 입장 허용, 내보낸 참여자의 개인 코드는 거절",
  backToFive.json?.participants?.length === 5 && oldPersonal.status === 404
  && replacement.status === 201 && replacement.json?.participants?.length === 6 && replacement.json?.me?.id !== winnerId);

if (failures) {
  console.log(`방 여정 점검 실패: ${failures}개`);
  process.exit(1);
}
console.log("방 여정 점검 모두 통과");
