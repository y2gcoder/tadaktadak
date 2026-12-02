#!/usr/bin/env node
// smoke.sh에서 임시 D1을 대상으로 실행한다. preview에서는 빌드한 Worker와 고정 시각 SQLite로 쓰기 경합도 재현한다.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { CARDS_OPEN_AT } from "../shared/cards.ts";
import { openClockD1 } from "./lib/clock-d1.mjs";

const [base, mode] = process.argv.slice(2);
assert.ok(base, "사용법: node scripts/room-management-flow.mjs <base-url> [preview]");
const BEFORE = new Date(Date.parse(CARDS_OPEN_AT) - 1).toISOString();

function browser(origin, send = fetch) {
  const ip = `2001:db8:${randomBytes(12).toString("hex").match(/.{4}/g).join(":")}`;
  let cookie;
  return async (method, path, body, extraHeaders) => {
    const request = new Request(origin + path, {
      method,
      headers: {
        "CF-Connecting-IP": ip,
        ...(cookie && { Cookie: cookie }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const response = await send(request);
    const next = response.headers.getSetCookie()[0]?.split(";")[0];
    if (next) cookie = next;
    return response;
  };
}

async function data(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  return response.json();
}

async function denied(response, status, error) {
  assert.equal(response.headers.getSetCookie().length, 0);
  assert.deepEqual(await data(response, status), { error });
}

async function fixture(origin, send) {
  const owner = browser(origin, send);
  const member = browser(origin, send);
  const observer = browser(origin, send);
  const entry = await data(await owner("POST", "/api/rooms", { name: "관리 방장" }), 201);
  const code = entry.room.code;
  const room = `/api/rooms/${entry.room.id}`;
  const guest = await data(await member("POST", "/api/rooms/join", { code, name: "내보낼 친구" }), 201);
  const watcher = await data(await observer("POST", "/api/rooms/join", { code, name: "남은 친구" }), 201);
  const { personalCode } = await data(await member("GET", `${room}/personal-code`), 200);
  return {
    owner, member, observer, room, code, personalCode,
    ownerId: entry.me.id, memberId: guest.me.id, observerId: watcher.me.id,
    invite: `${room}/invite-code`,
    remove: `${room}/participants/${guest.me.id}`,
    decorations: `${room}/decorations`,
    cards: `${room}/cards`,
    gifts: `${room}/gifts`,
  };
}

const decoration = () => ({ id: randomUUID(), kind: "heart", x: 100, y: 75 });
const card = (recipientId) => ({ cardId: randomBytes(16).toString("hex"), recipientId, body: "겨울 인사" });
const gift = () => ({ giftId: randomBytes(16).toString("hex"), item: "star", body: "트리 아래 인사" });

async function verifyWorker() {
  const f = await fixture(base);
  const { owner, member, observer, room, code, personalCode, memberId, ownerId, invite, remove, decorations, cards, gifts } = f;
  const secondDevice = browser(base);
  const foreign = browser(base);
  const anonymous = browser(base);
  const other = await data(await member("POST", "/api/rooms", { name: "다른 방장" }), 201);
  const foreignRoom = await data(await foreign("POST", "/api/rooms", { name: "또 다른 방장" }), 201);
  const recovered = await data(await secondDevice("POST", "/api/rooms/reenter", { personalCode }), 200);
  assert.equal(recovered.me.id, memberId);

  for (const [caller, status, error] of [
    [member, 403, "not_owner"], [foreign, 404, "room_not_found"], [anonymous, 404, "room_not_found"],
  ]) {
    await denied(await caller("POST", invite, { code }), status, error);
    await denied(await caller("DELETE", remove), status, error);
  }
  await denied(await owner("POST", invite, { code }, { Origin: "https://example.test" }), 403, "forbidden_origin");
  await denied(await owner("DELETE", remove, undefined, { Origin: "https://example.test" }), 403, "forbidden_origin");
  await denied(await owner("DELETE", `${room}/participants/${ownerId}`), 400, "invalid_request");
  await denied(await owner("DELETE", `${room}/participants/${foreignRoom.me.id}`), 404, "participant_not_found");
  console.log("ok    방장만 관리 가능, 본인·다른 방 참여자·다른 출처 거절");

  const rotated = await data(await owner("POST", invite, { code }), 200);
  assert.ok(/^[0-9]{8}$/.test(rotated.room.code) && rotated.room.code !== code, "새 숫자 8자리 입장 코드");
  await denied(await owner("POST", invite, { code }), 409, "room_code_changed");
  await denied(await anonymous("POST", "/api/rooms/join", { code, name: "이전 초대" }), 404, "code_not_found");
  await denied(await member("POST", "/api/rooms/join", { code, name: "이미 참여함" }), 404, "code_not_found");
  const joined = await data(await anonymous("POST", "/api/rooms/join", { code: rotated.room.code, name: "새 초대" }), 201);
  assert.equal(joined.room.id, rotated.room.id);
  assert.notEqual(joined.me.id, ownerId);
  const concurrent = await Promise.all([
    foreign("POST", "/api/rooms/join", { code: rotated.room.code, name: "동시에 입장" }),
    foreign("POST", "/api/rooms/join", { code: rotated.room.code, name: "동시에 입장" }),
  ]);
  assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 201]);
  assert.equal((await concurrent[0].json()).me.id, (await concurrent[1].json()).me.id);
  assert.ok((await data(await member("GET", room), 200)).room.code === rotated.room.code, "기존 참여자도 새 코드를 조회");
  console.log("ok    입장 코드 교체 뒤 이전 코드와 오래된 교체 요청 거절, 새 코드로 입장, 기존 참여 유지");

  const kept = decoration();
  const hidden = decoration();
  await data(await observer("POST", decorations, kept), 201);
  await data(await member("POST", decorations, hidden), 201);
  const before = await observer("GET", decorations);
  const oldEtag = before.headers.get("ETag");
  assert.equal((await data(before, 200)).decorations.length, 2);

  const keptGift = gift();
  const hiddenGift = gift();
  await data(await observer("POST", gifts + "/items", keptGift), 201);
  await data(await member("POST", gifts + "/items", hiddenGift), 201);
  const giftsBefore = await observer("GET", gifts);
  const oldGiftEtag = giftsBefore.headers.get("ETag");
  assert.ok(oldGiftEtag);
  assert.equal((await data(giftsBefore, 200)).gifts.length, 2);

  const toMember = card(memberId);
  const fromMember = card(f.observerId);
  const sent = await observer("POST", cards, toMember);
  const open = sent.status === 409;
  if (open) {
    await denied(sent, 409, "cards_closed");
  } else {
    assert.deepEqual(await data(sent, 201), { id: toMember.cardId });
    assert.deepEqual(await data(await member("POST", cards, fromMember), 201), { id: fromMember.cardId });
    assert.deepEqual(await data(await observer("GET", cards), 200), { open: false, opensAt: CARDS_OPEN_AT });
  }

  const removed = await data(await owner("DELETE", remove), 200);
  assert.ok(!removed.participants.some(({ id }) => id === memberId), "관리 응답의 참여자 목록에서 제외");
  assert.ok(!(await data(await observer("GET", room), 200)).participants.some(({ id }) => id === memberId));
  await denied(await owner("DELETE", remove), 404, "participant_not_found");

  for (const device of [member, secondDevice]) {
    await denied(await device("GET", room), 404, "room_not_found");
    await denied(await device("GET", `${room}/personal-code`), 404, "room_not_found");
    await denied(await device("POST", "/api/rooms/reenter", { personalCode }), 404, "personal_code_not_found");
    await denied(await device("GET", decorations, undefined, { "If-None-Match": oldEtag }), 404, "room_not_found");
    await denied(await device("GET", cards), 404, "room_not_found");
    await denied(await device("GET", `${cards}/${toMember.cardId}`), 404, "room_not_found");
    await denied(await device("POST", cards, fromMember), 404, "room_not_found");
    await denied(await device("GET", gifts, undefined, { "If-None-Match": oldGiftEtag }), 404, "room_not_found");
    await denied(await device("POST", gifts + "/items", gift()), 404, "room_not_found");
  }
  await denied(await browser(base)("POST", "/api/rooms/reenter", { personalCode }), 404, "personal_code_not_found");
  assert.equal((await data(await member("GET", `/api/rooms/${other.room.id}`), 200)).me.id, other.me.id);
  const links = await data(await member("GET", "/api/me/rooms"), 200);
  assert.deepEqual(links.rooms.map(({ id }) => id), [other.room.id]);
  console.log("ok    두 기기 모두 방·개인 코드·받은 카드 접근 철회, 새 기기에서 옛 개인 코드 거절, 다른 방 연결 보존");

  const after = await observer("GET", decorations, undefined, { "If-None-Match": oldEtag });
  assert.notEqual(after.headers.get("ETag"), oldEtag);
  assert.deepEqual((await data(after, 200)).decorations.map(({ id }) => id), [kept.id]);
  const position = { x: 101, y: 75, version: 1 };
  await denied(await observer("PATCH", `${decorations}/${hidden.id}`, position), 404, "decoration_not_found");
  await denied(await observer("DELETE", `${decorations}/${hidden.id}`), 404, "decoration_not_found");
  await denied(await member("POST", decorations, decoration()), 404, "room_not_found");
  await denied(await member("PATCH", `${decorations}/${hidden.id}`, position), 404, "room_not_found");
  await denied(await member("DELETE", `${decorations}/${hidden.id}`), 404, "room_not_found");
  if (!open) {
    await denied(await observer("POST", cards, toMember), 404, "recipient_not_found");
    await denied(await observer("POST", cards, card(memberId)), 404, "recipient_not_found");
    assert.deepEqual(await data(await observer("GET", cards), 200), { open: false, opensAt: CARDS_OPEN_AT });
  }
  const giftsAfter = await observer("GET", gifts, undefined, { "If-None-Match": oldGiftEtag });
  assert.notEqual(giftsAfter.headers.get("ETag"), oldGiftEtag);
  assert.deepEqual((await data(giftsAfter, 200)).gifts.map(({ id }) => id), [keptGift.giftId]);
  const newIdentity = await data(await member("POST", "/api/rooms/join", { code: rotated.room.code, name: "새 참여" }), 201);
  assert.notEqual(newIdentity.me.id, memberId);
  await denied(await member("POST", "/api/rooms/reenter", { personalCode }), 404, "personal_code_not_found");
  console.log("ok    내보낸 참여자의 장식·선물 상자·이전 ETag와 쓰기 권한 제거, 전송 가능 시간에는 해당 양말로 전송·재시도 거절, 현재 코드로 새 신원 입장");
}

async function verifyContentLimits() {
  const r = await fixture(base);
  const otherDevice = browser(base);
  await data(await otherDevice("POST", "/api/rooms/reenter", { personalCode: r.personalCode }), 200);

  const placed = Array.from({ length: 5 }, decoration);
  for (const item of placed) await data(await r.member("POST", r.decorations, item), 201);
  const lastDecorations = [decoration(), decoration()];
  const decRace = await Promise.all([r.member, otherDevice].map((send, i) => send("POST", r.decorations, lastDecorations[i])));
  assert.deepEqual(decRace.map(({ status }) => status).sort(), [201, 409], "장식 마지막 자리 경합");
  const whichDecoration = decRace.findIndex(({ status }) => status === 201);
  const sixth = lastDecorations[whichDecoration];
  await denied(decRace[1 - whichDecoration], 409, "decoration_limit");
  await data(await otherDevice("POST", r.decorations, sixth), 200);
  await data(await r.member("PATCH", `${r.decorations}/${sixth.id}`, { x: 101, y: 76, version: 1 }), 200);
  await data(await r.observer("POST", r.decorations, decoration()), 201);
  assert.equal((await data(await r.observer("GET", r.decorations), 200)).decorations.length, 7);
  assert.equal((await r.member("DELETE", `${r.decorations}/${sixth.id}`)).status, 204);
  await data(await otherDevice("POST", r.decorations, decoration()), 201);

  const items = r.gifts + "/items";
  const firstGift = gift();
  await data(await r.member("POST", items, firstGift), 201);
  const legacy = { giftId: gift().giftId, body: "두 번째 글 선물" };
  const item = gift();
  const giftRace = await Promise.all([r.member("POST", r.gifts, legacy), otherDevice("POST", items, item)]);
  assert.deepEqual(giftRace.map(({ status }) => status).sort(), [201, 409], "두 선물 경로의 마지막 자리 경합");
  const whichGift = giftRace.findIndex(({ status }) => status === 201);
  await denied(giftRace[1 - whichGift], 409, "gift_limit");
  await data(await otherDevice("POST", items, firstGift), 200);
  await data(await otherDevice("POST", whichGift === 0 ? r.gifts : items, [legacy, item][whichGift]), 200);
  await denied(await otherDevice("POST", items, { ...firstGift, body: "바뀐 글" }), 409, "gift_conflict");
  await data(await r.observer("POST", items, gift()), 201);
  assert.equal((await data(await r.observer("GET", r.gifts), 200)).gifts.length, 3);

  await data(await r.owner("DELETE", r.remove), 200);
  await denied(await otherDevice("POST", items, firstGift), 404, "room_not_found");
  await denied(await otherDevice("POST", r.decorations, placed[0]), 404, "room_not_found");
  assert.equal((await data(await r.observer("GET", r.gifts), 200)).gifts.length, 1);
  assert.equal((await data(await r.observer("GET", r.decorations), 200)).decorations.length, 1);
  console.log("ok    참가자별 장식 6개·선물 2개, 두 기기의 마지막 자리 경합, 같은 ID 재시도, 다른 사람의 자리와 내보내기 보존");
}

// SQL을 준비한 뒤 실행 직전에 다른 Worker 요청을 끝내서 경합 순서를 고정한다.
function interruptWrite(binding, target, beforeWrite) {
  const tracked = new WeakSet();
  let count = 0;
  async function interrupt() {
    count += 1;
    await beforeWrite();
  }
  return {
    prepare(sql) {
      const prepared = binding.prepare(sql);
      if (!target.test(sql.trim())) return prepared;
      return {
        ...prepared,
        bind(...args) {
          const statement = prepared.bind(...args);
          const wrapped = {
            ...statement,
            async first(...params) {
              await interrupt();
              return statement.first(...params);
            },
            async run() {
              await interrupt();
              return statement.run();
            },
          };
          tracked.add(wrapped);
          return wrapped;
        },
      };
    },
    async batch(statements) {
      if (statements.some((statement) => tracked.has(statement))) await interrupt();
      return binding.batch(statements);
    },
    verify() {
      assert.equal(count, 1, "쓰기 직전 지정한 순서로 한 번 경합");
    },
  };
}

async function verifyRacesAndOpenedCards() {
  const { default: worker } = await import("../dist/worker/index.js");
  const origin = "http://localhost";
  let now = BEFORE;
  const { db, binding } = openClockD1(() => now);
  const send = (request) => worker.fetch(request, { DB: binding });
  try {
    const f = await fixture(origin, send);
    const joinPath = "/api/rooms/join";
    for (const name of ["네 번째", "다섯 번째"]) {
      await data(await browser(origin, send)("POST", joinPath, { code: f.code, name }), 201);
    }

    let sharedBinding = binding;
    const shared = browser(origin, (request) => worker.fetch(request, { DB: sharedBinding }));
    await data(await shared("POST", "/api/rooms", { name: "같은 브라우저 세션" }), 201);
    let lastSeat;
    const sharedRace = interruptWrite(binding, /^insert into participants\b/, async () => {
      sharedBinding = binding;
      lastSeat = await data(await shared("POST", joinPath, { code: f.code, name: "먼저 온 요청" }), 201);
    });
    sharedBinding = sharedRace;
    const duplicate = await data(await shared("POST", joinPath, { code: f.code, name: "나중에 쓰는 요청" }), 200);
    sharedRace.verify();
    assert.equal(duplicate.me.id, lastSeat.me.id);
    assert.equal(duplicate.rejoined, true);
    assert.equal(duplicate.participants.length, 6);
    console.log("ok    같은 세션의 동시 요청 중 먼저 쓴 요청으로 마지막 자리가 차도 나중 요청은 같은 참여자로 이어짐");

    const roomCount = (table) => db.prepare(`select count(*) as n from ${table}`).get().n;
    const people = roomCount("participants");
    const sessions = roomCount("browser_sessions");
    const joiningDb = interruptWrite(binding, /^insert into participants\b/, async () => {
      await data(await f.owner("POST", f.invite, { code: f.code }), 200);
    });
    const joining = browser(origin, (request) => worker.fetch(request, { DB: joiningDb }));
    await denied(await joining("POST", "/api/rooms/join", { code: f.code, name: "교체 도중 입장" }), 404, "code_not_found");
    joiningDb.verify();
    assert.equal(roomCount("participants"), people);
    assert.equal(roomCount("browser_sessions"), sessions);
    const roomId = f.room.split("/").at(-1);
    assert.throws(() => db.prepare("update rooms set code = ? where id = ?").run(f.code, roomId), /rooms\.code is retired/);
    assert.throws(() => db.prepare("insert into rooms (id, code, created_at) values (?, ?, ?)").run(randomUUID(), f.code, BEFORE),
      /rooms\.code is retired/);
    console.log("ok    만석 방의 옛 코드 조회 후 쓰기 전에 교체 → 409 대신 404, 참여자·브라우저 세션 증가 없음");

    const memberCard = card(f.observerId);
    const activeCard = card(f.observerId);
    const toMember = card(f.memberId);
    await data(await f.member("POST", f.cards, memberCard), 201);
    await data(await f.owner("POST", f.cards, activeCard), 201);
    await data(await f.observer("POST", f.cards, toMember), 201);
    now = CARDS_OPEN_AT;
    const visible = await data(await f.observer("GET", f.cards), 200);
    assert.deepEqual(new Set(visible.cards.map(({ id }) => id)), new Set([memberCard.cardId, activeCard.cardId]));
    assert.equal((await data(await f.observer("GET", `${f.cards}/${memberCard.cardId}`), 200)).from.id, f.memberId);
    assert.equal((await data(await f.member("GET", `${f.cards}/${toMember.cardId}`), 200)).id, toMember.cardId);
    now = BEFORE;

    const reenteringDb = interruptWrite(binding, /^insert into participant_sessions\b/, async () => {
      await data(await f.owner("DELETE", f.remove), 200);
    });
    const reentering = browser(origin, (request) => worker.fetch(request, { DB: reenteringDb }));
    await denied(await reentering("POST", "/api/rooms/reenter", { personalCode: f.personalCode }), 404, "personal_code_not_found");
    reenteringDb.verify();
    assert.equal(roomCount("browser_sessions"), sessions);
    await denied(await f.observer("POST", f.cards, toMember), 404, "recipient_not_found");
    now = CARDS_OPEN_AT;
    const remaining = await data(await f.observer("GET", f.cards), 200);
    assert.deepEqual(remaining.cards.map(({ id }) => id), [activeCard.cardId]);
    await denied(await f.observer("GET", `${f.cards}/${memberCard.cardId}`), 404, "card_not_found");
    assert.equal((await data(await f.observer("GET", `${f.cards}/${activeCard.cardId}`), 200)).id, activeCard.cardId);
    await denied(await f.member("GET", f.cards), 404, "room_not_found");
    await denied(await f.member("GET", `${f.cards}/${toMember.cardId}`), 404, "room_not_found");
    assert.equal(roomCount("cards"), 3);
    console.log("ok    개인 코드 조회 후 내보내면 재입장 쓰기 없음, 공개 정각에 내보낸 발신자·수신자의 카드 열람 숨김");
    now = BEFORE;

    // 각 요청에서 DB 쓰기 직전에 내보낸다. 넘겨받은 쿠키는 해당 시험용 요청 안에서만 사용한다.
    for (const operation of ["달기", "옮기기", "떼기", "발신", "수신", "선물"]) {
      const r = await fixture(origin, send);
      const item = decoration();
      await data(await r.member("POST", r.decorations, item), 201);
      const pendingDecoration = decoration();
      const pendingCard = card(operation === "수신" ? r.memberId : r.ownerId);
      const pendingGift = gift();
      const operations = {
        달기: [/^insert into decorations\b/, "POST", r.decorations, pendingDecoration, "room_not_found"],
        옮기기: [/^update decorations\b/, "PATCH", `${r.decorations}/${item.id}`, { x: 101, y: 75, version: 1 }, "room_not_found"],
        떼기: [/^delete from decorations\b/, "DELETE", `${r.decorations}/${item.id}`, undefined, "room_not_found"],
        발신: [/^insert into cards\b/, "POST", r.cards, pendingCard, "room_not_found"],
        수신: [/^insert into cards\b/, "POST", r.cards, pendingCard, "recipient_not_found"],
        선물: [/^insert into gifts\b/, "POST", r.gifts + "/items", pendingGift, "room_not_found"],
      };
      const [target, method, path, body, error] = operations[operation];
      const raceDb = interruptWrite(binding, target, async () => data(await r.owner("DELETE", r.remove), 200));
      const caller = browser(origin, (request) => worker.fetch(request, { DB: raceDb }));
      const personalCode = operation === "수신"
        ? (await data(await r.owner("GET", `${r.room}/personal-code`), 200)).personalCode
        : r.personalCode;
      await data(await caller("POST", "/api/rooms/reenter", { personalCode }), 200);
      await denied(await caller(method, path, body), 404, error);
      raceDb.verify();
      assert.equal(db.prepare("select count(*) as n from decorations where id = ?").get(pendingDecoration.id).n, 0);
      assert.deepEqual({ ...db.prepare("select x, version from decorations where id = ?").get(item.id) }, { x: 100, version: 1 });
      assert.equal(db.prepare("select count(*) as n from cards where id = ?").get(pendingCard.cardId).n, 0);
      assert.equal(db.prepare("select count(*) as n from gifts where id = ?").get(pendingGift.giftId).n, 0);
    }
    console.log("ok    쓰기 직전에 내보내면 진행 중 장식 달기·옮기기·떼기, 카드 발신·수신, 선물 남기기 모두 저장 거절");
  } finally {
    db.close();
  }
}

await verifyContentLimits();
await verifyWorker();
if (mode === "preview") await verifyRacesAndOpenedCards();
