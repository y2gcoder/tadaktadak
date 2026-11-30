import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { sendCard } from "../worker/cards.ts";

const [base] = process.argv.slice(2);

async function json(response, status, body) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), body);
}

// 실제 마이그레이션과 전송 핸들러를 실행하고, SQLite의 현재 시각만 바꾼다.
async function verifyCutoff() {
  const db = new DatabaseSync(":memory:");
  try {
    for (const file of ["0001_rooms.sql", "0004_cards.sql"]) {
      db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
    }
    const roomId = crypto.randomUUID();
    const foreignRoomId = crypto.randomUUID();
    const foreignRecipientId = crypto.randomUUID();
    const senderId = crypto.randomUUID();
    const recipientId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const token = crypto.randomUUID();
    const tokenHash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("hex");
    const createdAt = new Date().toISOString();
    const room = db.prepare("insert into rooms (id, code, created_at) values (?, ?, ?)");
    room.run(roomId, "00000001", createdAt);
    room.run(foreignRoomId, "00000002", createdAt);
    db.prepare("insert into browser_sessions values (?, ?, ?)").run(sessionId, tokenHash, createdAt);
    const participant = db.prepare("insert into participants (id, room_id, name, role, joined_at) values (?, ?, ?, ?, ?)");
    participant.run(senderId, roomId, "보낸이", "owner", createdAt);
    participant.run(recipientId, roomId, "받는이", "member", createdAt);
    participant.run(foreignRecipientId, foreignRoomId, "다른 방", "owner", createdAt);
    db.prepare("insert into participant_sessions values (?, ?, ?, ?)").run(sessionId, roomId, senderId, createdAt);

    let now;
    db.function("strftime", (format, source) => {
      assert.equal(format, "%Y-%m-%dT%H:%M:%fZ");
      assert.equal(source, "now");
      return now;
    });
    const env = {
      DB: {
        prepare(sql) {
          const statement = db.prepare(sql);
          return { bind: (...args) => ({ first: async () => statement.get(...args) ?? null }) };
        },
      },
    };

    const send = (cardId, overrides) => sendCard(new Request(`http://localhost/api/rooms/${roomId}/cards`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `tadak_session=${token}` },
      body: JSON.stringify({ cardId, recipientId, body: "메리 크리스마스", ...overrides }),
    }), env, roomId);

    const firstId = "1".repeat(32);
    const secondId = "2".repeat(32);
    const closedId = "3".repeat(32);
    now = "2026-12-24T14:59:59.999Z";
    await json(await send(firstId, { senderId: foreignRecipientId, roomId: foreignRoomId }), 201, { id: firstId });
    await json(await send(secondId, { body: "한 장 더" }), 201, { id: secondId });
    await json(await send(firstId, { body: "다른 내용" }), 409, { error: "card_conflict" });
    await json(await send(closedId, { recipientId: foreignRecipientId }), 404, { error: "recipient_not_found" });
    now = "2026-12-24T15:00:00.000Z";
    await json(await send(closedId), 409, { error: "cards_closed" });
    await json(await send(firstId), 200, { id: firstId });
    now = "2026-12-24T15:00:00.001Z";
    await json(await send(closedId), 409, { error: "cards_closed" });
    assert.deepEqual(db.prepare("select id, room_id, sender_id, recipient_id, body, created_at from cards order by id").all().map(row => ({ ...row })), [{
      id: firstId, room_id: roomId, sender_id: senderId, recipient_id: recipientId, body: "메리 크리스마스",
      created_at: "2026-12-24T14:59:59.999Z",
    }, {
      id: secondId, room_id: roomId, sender_id: senderId, recipient_id: recipientId, body: "한 장 더",
      created_at: "2026-12-24T14:59:59.999Z",
    }]);
    console.log("ok    본문의 방·발신자 ID 무시, 같은 친구에게 두 장 저장, 다른 방 수신자와 다른 내용의 재시도 거절");
    console.log("ok    카드 마감 1ms 전은 저장, 정각과 1ms 후에는 새 카드 거절, 같은 요청의 재시도는 기존 카드 확인");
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
  }
  console.log("ok    미인증·다른 방 세션·빈 본문 거절");
}

await verifyCutoff();
if (base) await verifyWorker();
