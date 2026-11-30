// 카드 전송·열람 여정과 권한 경계 점검: node scripts/card-flow.mjs [base-url]
// 고정 시각 검증(마감·공개 경계)은 실제 마이그레이션과 Worker 핸들러를 node:sqlite 위에서 실행하고 SQL의 현재 시각만 바꾼다(scripts/lib/clock-d1.mjs).
// base-url을 주면 smoke.sh가 띄운 Worker·임시 D1에서 실행 시점의 동작도 확인한다.
// 카드 본문은 시험용 문장이지만 출력에는 남기지 않는다. 실패 메시지에는 상태 코드와 키만 나온다.
import assert from "node:assert/strict";
import { listReceivedCards, readReceivedCard, sendCard } from "../worker/cards.ts";
import { openClockD1 } from "./lib/clock-d1.mjs";

const [base] = process.argv.slice(2);
const BEFORE = "2026-12-24T14:59:59.999Z";
const AT = "2026-12-24T15:00:00.000Z";
const AFTER = "2026-12-24T15:00:00.001Z";

async function json(response, status, body) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), body);
}

async function sha256Hex(value) {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).toString("hex");
}

// 고정 시각 검증용 방. rooms는 { 방 별칭: [참여자 이름, ...] }이고(첫 사람이 방장), 참여자마다 브라우저 세션 하나를 만든다.
async function fixture(rooms) {
  let now = BEFORE;
  const { db, binding } = openClockD1(() => now);
  const createdAt = new Date().toISOString();
  const ids = {};
  const cookies = {};
  for (const [index, [room, members]] of Object.entries(rooms).entries()) {
    ids[room] = crypto.randomUUID();
    db.prepare("insert into rooms (id, code, created_at) values (?, ?, ?)").run(ids[room], String(index + 1).padStart(8, "0"), createdAt);
    for (const [order, name] of members.entries()) {
      ids[name] = crypto.randomUUID();
      const sessionId = crypto.randomUUID();
      const token = crypto.randomUUID();
      db.prepare("insert into browser_sessions values (?, ?, ?)").run(sessionId, await sha256Hex(token), createdAt);
      db.prepare("insert into participants (id, room_id, name, role, joined_at) values (?, ?, ?, ?, ?)")
        .run(ids[name], ids[room], name, order === 0 ? "owner" : "member", createdAt);
      db.prepare("insert into participant_sessions (session_id, room_id, participant_id, created_at) values (?, ?, ?, ?)")
        .run(sessionId, ids[room], ids[name], createdAt);
      cookies[name] = `tadak_session=${token}`;
    }
  }
  return { db, env: { DB: binding }, ids, cookies, setNow: (value) => { now = value; } };
}

// 실제 마이그레이션과 전송 핸들러를 실행하고, SQLite의 현재 시각만 바꾼다.
async function verifyCutoff() {
  const { db, env, ids, cookies, setNow } = await fixture({ room: ["보낸이", "받는이"], foreign: ["다른 방"] });
  try {
    const roomId = ids.room;
    const recipientId = ids["받는이"];
    const send = (cardId, overrides) => sendCard(new Request(`http://localhost/api/rooms/${roomId}/cards`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookies["보낸이"] },
      body: JSON.stringify({ cardId, recipientId, body: "메리 크리스마스", ...overrides }),
    }), env, roomId);

    const firstId = "1".repeat(32);
    const secondId = "2".repeat(32);
    const closedId = "3".repeat(32);
    setNow(BEFORE);
    await json(await send(firstId, { senderId: ids["다른 방"], roomId: ids.foreign }), 201, { id: firstId });
    await json(await send(secondId, { body: "한 장 더" }), 201, { id: secondId });
    await json(await send(firstId, { body: "다른 내용" }), 409, { error: "card_conflict" });
    await json(await send(closedId, { recipientId: ids["다른 방"] }), 404, { error: "recipient_not_found" });
    setNow(AT);
    await json(await send(closedId), 409, { error: "cards_closed" });
    await json(await send(firstId), 200, { id: firstId });
    setNow(AFTER);
    await json(await send(closedId), 409, { error: "cards_closed" });
    assert.deepEqual(db.prepare("select id, room_id, sender_id, recipient_id, body, created_at from cards order by id").all().map(row => ({ ...row })), [{
      id: firstId, room_id: roomId, sender_id: ids["보낸이"], recipient_id: recipientId, body: "메리 크리스마스", created_at: BEFORE,
    }, {
      id: secondId, room_id: roomId, sender_id: ids["보낸이"], recipient_id: recipientId, body: "한 장 더", created_at: BEFORE,
    }]);
    console.log("ok    본문의 방·발신자 ID 무시, 같은 친구에게 두 장 저장, 다른 방 수신자와 다른 내용의 재시도 거절");
    console.log("ok    카드 마감 1ms 전은 저장, 정각과 1ms 후에는 새 카드 거절, 같은 요청의 재시도는 기존 카드 확인");
  } finally {
    db.close();
  }
}

// 받은 카드 목록과 한 장 열기. 공개 1ms 전·정각·1ms 후에 수신자·발신자·같은 방의 제3자·다른 방·세션 없음을 확인한다.
async function verifyReading() {
  const { db, env, ids, cookies, setNow } = await fixture({
    room: ["받는이", "보낸이", "제3자", "빈 양말"],
    foreign: ["다른 방"],
  });
  try {
    const roomId = ids.room;
    const bodies = { toRecipient1: "첫 번째 카드 본문 7f3a", toRecipient2: "두 번째 카드 본문 9c1e", toSender: "보낸이가 받은 카드 2b8d", foreign: "다른 방 카드 5d04" };
    const card = db.prepare("insert into cards (id, room_id, sender_id, recipient_id, body, created_at) values (?, ?, ?, ?, ?, ?)");
    const cardIds = { toRecipient1: "a".repeat(32), toRecipient2: "b".repeat(32), toSender: "c".repeat(32), foreign: "d".repeat(32) };
    // 받는이에게 보낸이·제3자가 한 장씩(만든 순서가 ID 순서와 반대), 보낸이에게 받는이가 한 장. 다른 방에는 자기 자신만 있다.
    card.run(cardIds.toRecipient2, roomId, ids["제3자"], ids["받는이"], bodies.toRecipient2, "2026-12-20T00:00:00.000Z");
    card.run(cardIds.toRecipient1, roomId, ids["보낸이"], ids["받는이"], bodies.toRecipient1, "2026-12-21T00:00:00.000Z");
    card.run(cardIds.toSender, roomId, ids["받는이"], ids["보낸이"], bodies.toSender, "2026-12-22T00:00:00.000Z");
    const foreignFriend = crypto.randomUUID();
    db.prepare("insert into participants (id, room_id, name, role, joined_at) values (?, ?, ?, ?, ?)")
      .run(foreignFriend, ids.foreign, "다른 방 친구", "member", new Date().toISOString());
    card.run(cardIds.foreign, ids.foreign, ids["다른 방"], foreignFriend, bodies.foreign, "2026-12-22T00:00:00.000Z");

    const get = (path, who) => new Request(`http://localhost${path}`, { headers: who ? { Cookie: cookies[who] } : {} });
    const list = (who, room = roomId) => listReceivedCards(get(`/api/rooms/${room}/cards`, who), env, room);
    const read = (who, cardId, room = roomId) => readReceivedCard(get(`/api/rooms/${room}/cards/${cardId}`, who), env, room, cardId);
    const everyBody = Object.values(bodies);
    // 응답 원문에 어떤 카드 본문도 없어야 한다(받는 사람이 그 카드를 여는 경우만 빼고).
    async function expect(response, status, body, allowed = []) {
      const text = await response.clone().text();
      for (const value of everyBody) if (!allowed.includes(value)) assert.ok(!text.includes(value), `HTTP ${response.status} 응답에 열람 권한 없는 카드 본문`);
      await json(response, status, body);
    }
    const summary = (id, sender) => ({ id, from: { id: ids[sender], name: sender } });
    const roomNotFound = { error: "room_not_found" };

    setNow(BEFORE);
    for (const who of ["받는이", "보낸이", "제3자", "빈 양말"]) {
      await expect(await list(who), 200, { open: false, opensAt: AT });
      for (const id of Object.values(cardIds)) await expect(await read(who, id), 409, { error: "cards_locked" });
    }
    await expect(await list(undefined), 404, roomNotFound);
    await expect(await read(undefined, cardIds.toRecipient1), 404, roomNotFound);
    await expect(await list("다른 방"), 404, roomNotFound);
    await expect(await read("다른 방", cardIds.toRecipient1), 404, roomNotFound);
    await expect(await read("다른 방", cardIds.foreign, ids.foreign), 409, { error: "cards_locked" });
    console.log("ok    공개 1ms 전: 모든 참여자에게 잠김 상태만(카드 수·발신자·본문 없음), 한 장 열기는 409, 세션 없음·다른 방은 404");

    for (const time of [AT, AFTER]) {
      setNow(time);
      await expect(await list("받는이"), 200, {
        open: true, opensAt: AT, cards: [summary(cardIds.toRecipient2, "제3자"), summary(cardIds.toRecipient1, "보낸이")],
      });
      await expect(await read("받는이", cardIds.toRecipient1), 200, { ...summary(cardIds.toRecipient1, "보낸이"), body: bodies.toRecipient1 }, [bodies.toRecipient1]);
      await expect(await read("받는이", cardIds.toRecipient2), 200, { ...summary(cardIds.toRecipient2, "제3자"), body: bodies.toRecipient2 }, [bodies.toRecipient2]);
      // 받는이가 보낸 카드는 받는이가 열 수 없다.
      await expect(await read("받는이", cardIds.toSender), 404, { error: "card_not_found" });

      await expect(await list("보낸이"), 200, { open: true, opensAt: AT, cards: [summary(cardIds.toSender, "받는이")] });
      await expect(await read("보낸이", cardIds.toRecipient1), 404, { error: "card_not_found" });
      await expect(await read("제3자", cardIds.toRecipient1), 404, { error: "card_not_found" });
      await expect(await read("제3자", cardIds.toRecipient2), 404, { error: "card_not_found" });
      await expect(await list("제3자"), 200, { open: true, opensAt: AT, cards: [] });
      await expect(await list("빈 양말"), 200, { open: true, opensAt: AT, cards: [] });
      await expect(await read("빈 양말", "e".repeat(32)), 404, { error: "card_not_found" });

      await expect(await list(undefined), 404, roomNotFound);
      await expect(await read(undefined, cardIds.toRecipient1), 404, roomNotFound);
      await expect(await list("다른 방"), 404, roomNotFound);
      await expect(await read("다른 방", cardIds.toRecipient1), 404, roomNotFound);
      // 다른 방 세션이 자기 방 경로로 이 방 카드 ID를 물어도 없다. 자기 방에서 자기가 보낸 카드도 열 수 없다.
      await expect(await read("다른 방", cardIds.toRecipient1, ids.foreign), 404, { error: "card_not_found" });
      await expect(await read("다른 방", cardIds.foreign, ids.foreign), 404, { error: "card_not_found" });
      await expect(await list("다른 방", ids.foreign), 200, { open: true, opensAt: AT, cards: [] });
    }
    console.log("ok    공개 정각·1ms 후: 받는이만 자기 카드 2장을 보낸 순서로 목록에 받고 한 장씩 본문을 연다");
    console.log("ok    공개 정각·1ms 후: 발신자·같은 방 제3자·다른 방은 남의 카드 본문 404, 받은 카드 없음은 빈 목록, 세션 없음은 404");
  } finally {
    db.close();
  }
}

async function verifyWorker() {
  const post = (path, body, cookie) => fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie && { Cookie: cookie }) },
    body: JSON.stringify(body),
  });
  const create = async (name) => {
    const response = await post("/api/rooms", { name });
    assert.equal(response.status, 201);
    return { state: await response.json(), cookie: response.headers.getSetCookie()[0].split(";")[0] };
  };
  const sender = await create("카드 테스트 방장");
  const foreign = await create("다른 방 방장");
  const joined = await post("/api/rooms/join", { code: sender.state.room.code, name: "카드 받는 사람" });
  assert.equal(joined.status, 201);
  const { me: recipient } = await joined.json();
  const recipientCookie = joined.headers.getSetCookie()[0].split(";")[0];
  const path = `/api/rooms/${sender.state.room.id}/cards`;
  const first = {
    cardId: "a".repeat(32),
    recipientId: recipient.id,
    body: "첫 카드\n따뜻한 성탄절 보내",
    senderId: foreign.state.me.id,
    roomId: foreign.state.room.id,
  };

  await json(await post(path, first), 404, { error: "room_not_found" });
  await json(await post(path, first, foreign.cookie), 404, { error: "room_not_found" });
  await json(await post(path, { ...first, body: "  \n" }, sender.cookie), 400, { error: "invalid_card_body" });

  // 마감 경계는 위의 고정 시각 검증이 담당한다. 여기서는 새 카드 전송 결과로 실행 시점의 분기를 확인한다.
  const response = await post(path, first, sender.cookie);
  if (response.status === 409) {
    await json(response, 409, { error: "cards_closed" });
    // 호스트와 workerd의 로컬 시스템 시각은 같지만 응답을 받기까지 약간의 시간이 흐른다.
    assert.ok(Date.now() >= Date.parse("2026-12-24T15:00:00Z"));
    console.log("ok    Worker 카드 API는 현재 시각의 마감 상태를 반환");
  } else {
    await json(response, 201, { id: first.cardId });
    await json(await post(path, first, sender.cookie), 200, { id: first.cardId });
    const second = { ...first, cardId: "b".repeat(32), body: "두 번째 카드" };
    await json(await post(path, second, sender.cookie), 201, { id: second.cardId });
    await json(await post(path, { ...first, cardId: "c".repeat(32), recipientId: foreign.state.me.id }, sender.cookie), 404, { error: "recipient_not_found" });
    await json(await post(path, { ...first, cardId: "d".repeat(32), recipientId: sender.state.me.id }, sender.cookie), 404, { error: "recipient_not_found" });
    console.log("ok    Worker·D1에서 같은 친구에게 두 장 전송, 재시도 중복 저장 방지, 다른 방과 내 양말 거절, 본문 미반환");

    // 공개 전 열람: 받는 사람에게도 잠김 상태만 주고, 어떤 세션에도 본문을 주지 않는다. 공개 뒤 분기는 고정 시각 검증이 담당한다.
    const get = (url, cookie) => fetch(`${base}${url}`, { headers: cookie ? { Cookie: cookie } : {} });
    const noBody = async (response, status, expected) => {
      const text = await response.clone().text();
      for (const body of [first.body, second.body]) assert.ok(!text.includes(body), `HTTP ${response.status} 응답에 카드 본문`);
      await json(response, status, expected);
    };
    const locked = { open: false, opensAt: "2026-12-24T15:00:00.000Z" };
    await noBody(await get(path, recipientCookie), 200, locked);
    await noBody(await get(path, sender.cookie), 200, locked);
    await noBody(await get(`${path}/${first.cardId}`, recipientCookie), 409, { error: "cards_locked" });
    await noBody(await get(`${path}/${first.cardId}`, sender.cookie), 409, { error: "cards_locked" });
    await noBody(await get(path, foreign.cookie), 404, { error: "room_not_found" });
    await noBody(await get(`${path}/${first.cardId}`, foreign.cookie), 404, { error: "room_not_found" });
    await noBody(await get(path), 404, { error: "room_not_found" });
    await noBody(await get(`${path}/${first.cardId}`), 404, { error: "room_not_found" });
    await json(await get(`${path}/not-a-card-id`, sender.cookie), 404, { error: "not_found" });
    console.log("ok    Worker·D1에서 공개 전 받은 카드 목록은 잠김 상태만, 한 장 열기는 409, 다른 방·세션 없음은 404, 본문 미반환");
  }
  console.log("ok    미인증·다른 방 세션·빈 본문 거절");
}

await verifyCutoff();
await verifyReading();
if (base) await verifyWorker();
